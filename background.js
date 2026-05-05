// background.js

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    chrome.storage.local.get(['hasOnboarded'], (result) => {
      if (!result.hasOnboarded) {
        chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html') });
      }
    });
  }

  chrome.contextMenus.create({
    id: 'generate-notes',
    title: 'Generate Notes for this Video',
    contexts: ['video', 'page']
  });
});

chrome.runtime.onStartup.addListener(() => {
  pruneStorage();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'generate-notes') {
    chrome.storage.local.get(['extensionEnabled'], (res) => {
      if (res.extensionEnabled !== false) {
        chrome.tabs.sendMessage(tab.id, { type: 'TRIGGER_FULL_NOTES' }).catch(() => {});
      }
    });
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'auto-generate-notes') {
    chrome.storage.local.get(['extensionEnabled'], (res) => {
      if (res.extensionEnabled !== false) {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          if (tabs[0]) {
            chrome.tabs.sendMessage(tabs[0].id, { type: 'TRIGGER_FULL_NOTES' }).catch(() => {});
          }
        });
      }
    });
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'CAPTURE_VISIBLE_TAB') {
    chrome.tabs.captureVisibleTab(sender.tab.windowId, { format: 'png' }, (dataUrl) => {
      if (chrome.runtime.lastError) {
        sendResponse({ error: chrome.runtime.lastError.message });
      } else {
        sendResponse({ dataUrl });
      }
    });
    return true; // Keep channel open for async response
  } else if (message.type === 'GENERATE_NOTES') {
    generateNotes(message.videoData, sender.tab.id).catch(e => {
      console.warn('Note generation failed:', e.message);
      // No receiver (popup/sidebar closed) is expected; don't surface it as an extension error.
      chrome.tabs.sendMessage(sender.tab.id, { type: 'STREAM_ERROR', error: e.message }).catch(() => {});
      chrome.runtime.sendMessage({ type: 'STREAM_ERROR', error: e.message }).catch(() => {});
    });
    return true;
  } else if (message.type === 'OPEN_OPTIONS') {
      chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html') });
  } else if (message.type === 'UPDATE_AUTO_GENERATE') {
      if (message.enabled) {
          chrome.alarms.create('auto-generate-notes', { periodInMinutes: message.interval });
      } else {
          chrome.alarms.clear('auto-generate-notes');
      }
  } else if (message.type === 'GET_YT_PLAYER_RESPONSE') {
      chrome.scripting.executeScript({
          target: { tabId: sender.tab.id },
          world: 'MAIN',
          func: () => {
              try {
                  let tracks = [];
                  const player = document.querySelector('#movie_player');
                  if (player && typeof player.getPlayerResponse === 'function') {
                      let resp = player.getPlayerResponse();
                      if (resp && resp.captions && resp.captions.playerCaptionsTracklistRenderer) {
                          tracks = resp.captions.playerCaptionsTracklistRenderer.captionTracks || [];
                      }
                  }
                  if ((!tracks || tracks.length === 0) && window.ytInitialPlayerResponse) {
                      let resp = window.ytInitialPlayerResponse;
                      if (typeof resp === 'string') { try { resp = JSON.parse(resp); } catch(e) {} }
                      if (resp && resp.captions && resp.captions.playerCaptionsTracklistRenderer) {
                          tracks = resp.captions.playerCaptionsTracklistRenderer.captionTracks || [];
                      }
                  }
                  if (tracks && tracks.length > 0) {
                      let track = tracks.find(t => t.languageCode && t.languageCode.includes('en')) || tracks[0];
                      if (track && track.baseUrl) return track.baseUrl;
                  }
              } catch(e) {}
              return null;
          }
      }, async (injectionResults) => {
          if (chrome.runtime.lastError || !injectionResults || !injectionResults[0] || !injectionResults[0].result) {
              sendResponse({ error: "No transcript URL found in player state." });
              return;
          }
          
          let transcriptUrl = injectionResults[0].result;
          try {
              let res = await fetch(transcriptUrl);
              if (!res.ok) {
                  sendResponse({ error: "Failed to download transcript XML: " + res.status });
                  return;
              }
              let xmlText = await res.text();
              sendResponse({ xml: xmlText });
          } catch(e) {
              sendResponse({ error: "Network error downloading transcript." });
          }
      });
      return true;
  }
});

async function pruneStorage() {
  chrome.storage.local.getBytesInUse(null, (bytesInUse) => {
    // 8MB limit for pruning (10MB is total limit)
    const MAX_BYTES = 8 * 1024 * 1024;
    const WARNING_BYTES = 7 * 1024 * 1024;
    
    if (bytesInUse > WARNING_BYTES) {
        chrome.action.setBadgeText({ text: '!' });
        chrome.action.setBadgeBackgroundColor({ color: '#ff6b6b' });
    } else {
        chrome.action.setBadgeText({ text: '' });
    }

    if (bytesInUse > MAX_BYTES) {
      chrome.storage.local.get(['notes'], (result) => {
        let notes = result.notes || [];
        if (notes.length > 0) {
          // Sort by oldest first
          notes.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
          // Remove oldest 10%
          const toRemove = Math.max(1, Math.floor(notes.length * 0.1));
          notes = notes.slice(toRemove);
          chrome.storage.local.set({ notes }, () => {
             // check again
             pruneStorage();
          });
        }
      });
    }
  });
}

// -- Retry on transient provider errors (overload / rate limit) --
const GEMINI_PRIMARY_MODEL = 'gemini-3.8-flash';
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const RETRY_DELAYS_MS = [2000, 4000, 8000];

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function notifyStatus(tabId, text) {
  console.info('[VideotoObsidian]', text);
  chrome.runtime.sendMessage({ type: 'STREAM_STATUS', text }).catch(() => {});
  if (tabId) chrome.tabs.sendMessage(tabId, { type: 'STREAM_STATUS', text }).catch(() => {});
}

// Calls doFetch, retrying with backoff on 429/5xx or network errors.
// Returns the last response (which may still be an error); throws only if the final attempt has a network error.
async function fetchWithRetry(doFetch, label, tabId) {
  for (let attempt = 0; ; attempt++) {
    const isLast = attempt >= RETRY_DELAYS_MS.length;
    let response = null;
    try {
      response = await doFetch();
    } catch (e) {
      if (isLast) throw e;
    }
    if (response && (!RETRYABLE_STATUS.has(response.status) || isLast)) return response;

    let delay = RETRY_DELAYS_MS[attempt];
    const retryAfter = response ? Number(response.headers.get('retry-after')) : 0;
    if (retryAfter > 0) delay = Math.min(retryAfter * 1000, 30000);
    const reason = response ? `error ${response.status}` : 'network error';
    notifyStatus(tabId, `${label} is busy (${reason}). Retrying in ${Math.round(delay / 1000)}s (attempt ${attempt + 2} of ${RETRY_DELAYS_MS.length + 1})...`);
    await sleep(delay);
  }
}

// Asks Gemini which text models this key can use, and returns up to two alternatives
// to the primary model: Flash models first, newest version first.
async function listGeminiFallbackModels(apiKey, exclude) {
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&key=${apiKey}`);
    if (!res.ok) return [];
    const data = await res.json();
    const version = (name) => parseFloat((name.match(/^gemini-([\d.]+)/) || [])[1]) || 0;
    return (data.models || [])
      .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map(m => m.name.replace(/^models\//, ''))
      .filter(name => name !== exclude
        && /^gemini-[\d.]+-(flash|pro)/.test(name)
        && !/(preview|exp|image|tts|audio|live|embedding|thinking)/.test(name))
      .sort((a, b) => {
        const aFlash = a.includes('flash') ? 0 : 1;
        const bFlash = b.includes('flash') ? 0 : 1;
        return aFlash - bFlash || version(b) - version(a);
      })
      .slice(0, 2);
  } catch (_) {
    return [];
  }
}

async function generateNotes(videoData, tabId) {
  const syncStorage = await chrome.storage.sync.get(['apiKey', 'aiProvider', 'customEndpoint', 'customModel', 'ollamaModel', 'noteLanguage', 'noteDetailLevel']);
  const apiKey = (syncStorage.apiKey || '').trim();
  const aiProvider = syncStorage.aiProvider || 'Gemini';
  const customEndpoint = syncStorage.customEndpoint;
  const customModel = syncStorage.customModel;
  const ollamaModel = syncStorage.ollamaModel || 'llama3';
  const language = syncStorage.noteLanguage || 'English';
  const detailLevel = syncStorage.noteDetailLevel || 'Standard';

  if (!apiKey && aiProvider !== 'Custom') {
    throw new Error('API Key missing. Please set it in options.');
  }

  let detailInstruction = "";
  if (detailLevel === "Concise") {
      detailInstruction = "CONCISE MODE: Summarize the content efficiently. Cover all main ideas using short, concise bullet points. You MUST start the notes with a high-level Mermaid.js flowchart summarizing the core concept. Keep textual explanations brief.";
  } else if (detailLevel === "Comprehensive") {
      detailInstruction = "COMPREHENSIVE MODE: THIS IS AN ABSOLUTE DIRECTIVE. DO NOT SUMMARIZE. You MUST write at extreme length. Expand on every single concept, argument, and fact like a massive, highly-detailed textbook chapter. You MUST capture every single micro-detail, formula, and spoken concept from the transcript, BUT YOU MUST FULLY TRANSLATE IT into the target language. NEVER quote raw un-translated text. The final output should be exhaustively long and detailed. You MUST proactively generate MULTIPLE detailed flowcharts (3 to 5 diagrams) throughout the text.";
  } else {
      detailInstruction = "STANDARD MODE: Capture all key points and concepts comprehensively but without overwhelming verbosity. You MUST include SOME Mermaid.js flowcharts throughout the text to explain key processes clearly.";
  }

  const systemPrompt = `You are an expert note-taker for educational video content. Your primary directive is to use strictly ONLY the provided transcript and visual descriptions to generate notes. DO NOT add any outside knowledge. ${detailInstruction} 
  
Instead of using a rigid template, generate well-structured markdown notes that naturally follow the chronological flow of the video. Group related ideas under logical, descriptive headings. Use nested bullet points. Include code snippets in fenced code blocks. 

UNIVERSAL RULES (Must be applied in ALL modes):
1. **Key Terms Glossary:** Near the beginning of the notes, provide a "Key Terms Glossary". Extract the core technical terms mentioned in the video and define them strictly in the exact context of the video's content. Define them EXACTLY as the speaker defined them. Do not use outside dictionary definitions.
2. **Flashcards:** Near the end of your notes, provide a "Flashcards" section. Generate 3 to 5 critical spaced-repetition questions based STRICTLY on the video content. DO NOT put the flashcards in a code block. DO NOT use numbered lists. You MUST use standard markdown bullet points. Format each flashcard strictly on ONE SINGLE LINE exactly like this:
- Question text here :: Answer text here
Never use line breaks inside a flashcard. Never write "Question:" or "Answer:".
3. **Summary Flowchart:** At the very end of the notes, you MUST provide a highly detailed final "Summary Flowchart" using Mermaid.js. Do NOT just list 4 or 5 basic boxes. The flowchart MUST map out the entire video's structure, including deep sub-topics, key formulas, and main takeaways in a complex, multi-layered graph.

CRITICAL MATH FORMATTING (ZERO TOLERANCE):
1. YOU MUST USE ONLY DOLLAR SIGNS FOR MATH.
2. INLINE MATH: Must be wrapped tightly in single dollar signs with NO SPACES inside the dollar signs. (CORRECT: $y^2=4ax$ | INCORRECT: $ y^2=4ax $).
3. BLOCK MATH: Must be wrapped tightly in double dollar signs on their own lines. (CORRECT: $$\ny^2=4ax\n$$). You MUST NEVER output raw LaTeX without wrapping it in dollar signs.
4. BANNED SYNTAX: You are explicitly FORBIDDEN from using \\( \\), \\[ \\], ( ), or [ ] to wrap math. NEVER write equations like (y^2=4ax) or (a \cos \theta). Coordinate points MUST be completely inside the dollar signs: $(a \\cos \\theta, b \\sin \\theta)$.
5. DIGITAL LOGIC NOTATION: When writing Boolean algebra or digital logic equations, you MUST use Engineering notation (+, \\cdot, \\overline{}) instead of formal logic symbols (\\lor, \\land, \\lnot, ∨, ∧, ¬). For example, use $A + B$ for OR, $A \\cdot B$ for AND, and $\\overline{A}$ for NOT. NEVER use ∧, ∨, or ¬.

CRITICAL MERMAID FORMATTING: 1. You MUST strictly use the syntax NodeID["Label Text"] for nodes. The square brackets [ and ] are MANDATORY. 2. You MUST NOT use nested double quotes inside the label text. If you need quotes inside the label, use single quotes ('). 3. Every diagram MUST start with \`\`\`mermaid and end with \`\`\` on its own line. 4. NEVER write the word "Mermaid" in the text.

CRITICAL LANGUAGE REQUIREMENT (ZERO TOLERANCE): 
1. The selected language is: ${language}.
2. You MUST dynamically translate the ENTIRE transcript into ${language}.
3. BANNED BEHAVIOR: NEVER quote the original transcript verbatim if it is not in ${language} (e.g., do NOT output Hindi sentences). Translate absolutely everything.
4. The ENTIRE output must be exclusively in ${language} (except programming code).`;
  
  const userContent = `Video Title: ${videoData.title}\nPlatform: ${videoData.platform}\nCurrent Timestamp: ${videoData.currentTimestamp}\n\nTranscript:\n${videoData.transcript}\n\nVisual Descriptions (Screenshots/Snips):\n${(videoData.screenshotDescriptions || []).join('\\n')}\n`;

  let response;
  
  if (aiProvider === 'Gemini') {
    const geminiRequest = (model) => () => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userContent }] }]
      })
    });
    response = await fetchWithRetry(geminiRequest(GEMINI_PRIMARY_MODEL), 'Gemini', tabId);

    // Still overloaded / rate-limited after retries: try other Gemini models this key can use.
    if (RETRYABLE_STATUS.has(response.status)) {
      const fallbackModels = await listGeminiFallbackModels(apiKey, GEMINI_PRIMARY_MODEL);
      for (const model of fallbackModels) {
        notifyStatus(tabId, `${GEMINI_PRIMARY_MODEL} is still busy. Trying ${model}...`);
        const fallbackResponse = await geminiRequest(model)().catch(() => null);
        if (fallbackResponse && fallbackResponse.ok) {
          response = fallbackResponse;
          break;
        }
      }
    }
  } else if (aiProvider === 'Anthropic') {
    response = await fetchWithRetry(() => fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
        'anthropic-dangerous-direct-browser-access': 'true',
        'anthropic-beta': 'server-side-fallback-2026-07-01'
      },
      body: JSON.stringify({
        model: 'claude-opus-5-5',
        max_tokens: 64000,
        fallbacks: 'default',
        system: systemPrompt,
        stream: true,
        messages: [{ role: 'user', content: userContent }]
      })
    }), 'Anthropic', tabId);
  } else if (aiProvider === 'OpenAI') {
    response = await fetchWithRetry(() => fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'gpt-4o',
        stream: true,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent }
        ]
      })
    }), 'OpenAI', tabId);
  } else if (aiProvider === 'Ollama') {
    response = await fetchWithRetry(() => fetch('https://ollama.com/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: ollamaModel,
        stream: true,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent }
        ]
      })
    }), 'Ollama', tabId);
  } else if (aiProvider === 'Custom') {
    let endpoint = customEndpoint ? customEndpoint.trim() : '';
    if (!endpoint) throw new Error('Custom endpoint URL is missing. Please set it in options.');
    if (!endpoint.startsWith('http')) endpoint = 'http://' + endpoint;
    response = await fetchWithRetry(() => fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: customModel || 'test',
        stream: true,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent }
        ]
      })
    }), 'Custom', tabId);
  }

  if (!response.ok) {
    const errorText = await response.text();
    let detail = errorText;
    try {
      const parsed = JSON.parse(errorText);
      const err = Array.isArray(parsed) ? parsed[0]?.error : parsed.error;
      detail = (err && (err.message || err)) || errorText;
    } catch (_) { /* not JSON */ }
    if (response.status === 401 || response.status === 403) {
      throw new Error(`${aiProvider} rejected the API key (${response.status}: ${detail}). Check that the key belongs to ${aiProvider} and is still active, then re-enter it in Options.`);
    }
    if (response.status === 429) {
      throw new Error(`${aiProvider} rate limit or quota reached, even after retrying (${detail}). Wait a few minutes, or check your plan's usage limits.`);
    }
    if (RETRYABLE_STATUS.has(response.status)) {
      throw new Error(`${aiProvider} is overloaded right now (${response.status}), even after retrying. This is on the provider's side; please try again in a few minutes.`);
    }
    throw new Error(`${aiProvider} API error ${response.status}: ${detail}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let fullText = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    const chunk = decoder.decode(value, { stream: true });
    const lines = chunk.split('\n');
    
    for (const line of lines) {
      if (!line.trim()) continue;

      if (aiProvider === 'Ollama') {
        try {
          const data = JSON.parse(line);
          if (data.message && data.message.content) {
            let textChunk = data.message.content;
            fullText += textChunk;
            chrome.runtime.sendMessage({ type: 'STREAM_PROGRESS', chunk: textChunk, fullText }).catch(() => {});
            if (tabId) {
                chrome.tabs.sendMessage(tabId, { type: 'STREAM_PROGRESS', chunk: textChunk, fullText }).catch(() => {});
            }
          }
        } catch (e) {
          // Ignore
        }
      } else {
        if (line.startsWith('data: ') && line.trim() !== 'data: [DONE]') {
          try {
            const data = JSON.parse(line.slice(6));
            let textChunk = "";
            
            if (aiProvider === 'Gemini') {
              if (data.candidates && data.candidates[0].content && data.candidates[0].content.parts) {
                textChunk = data.candidates[0].content.parts[0].text;
              }
            } else if (aiProvider === 'Anthropic') {
              if (data.type === 'content_block_delta' && data.delta && data.delta.text) {
                textChunk = data.delta.text;
              }
            } else if (aiProvider === 'OpenAI' || aiProvider === 'Custom') {
              if (data.choices && data.choices[0].delta && data.choices[0].delta.content) {
                textChunk = data.choices[0].delta.content;
              }
            }

            if (textChunk) {
                fullText += textChunk;
                chrome.runtime.sendMessage({ type: 'STREAM_PROGRESS', chunk: textChunk, fullText }).catch(() => {});
                if (tabId) {
                    chrome.tabs.sendMessage(tabId, { type: 'STREAM_PROGRESS', chunk: textChunk, fullText }).catch(() => {});
                }
            }
          } catch (e) {
            // Ignore parse errors for incomplete chunks
          }
        }
      }
    }
  }

  // Finalize note saving
  const note = await saveGeneratedNote(videoData, fullText, language);

  chrome.runtime.sendMessage({ type: 'STREAM_COMPLETE', fullText }).catch(() => {});
  if (tabId) {
      chrome.tabs.sendMessage(tabId, { type: 'STREAM_COMPLETE', fullText }).catch(() => {});
  }

  // Automatically export to Obsidian
  exportToObsidianUri(note);
}

async function saveGeneratedNote(videoData, markdown, language) {
    const local = await chrome.storage.local.get(['notes']);
    const sync = await chrome.storage.sync.get(['defaultFolder', 'autoOrganizePlatform', 'autoOrganizeDate']);
    const notes = local.notes || [];

    const now = new Date();
    let folder = sync.defaultFolder || 'VideoNotes';
    if (sync.autoOrganizePlatform) {
        folder += '/' + videoData.platform;
    }
    if (sync.autoOrganizeDate) {
        folder += '/' + now.getFullYear() + '/' + String(now.getMonth() + 1).padStart(2, '0');
    }

    const note = {
        id: crypto.randomUUID(),
        title: videoData.title || 'Untitled Video',
        platform: videoData.platform,
        videoUrl: videoData.url,
        markdown: markdown,
        folder: folder,
        tags: ['video-notes', videoData.platform.toLowerCase(), language.toLowerCase()],
        screenshots: videoData.screenshots || [],
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        duration: videoData.duration || 'Unknown',
        wordCount: markdown.split(/\\s+/).length,
        language: language
    };

    notes.push(note);
    await chrome.storage.local.set({ notes });
    return note;
}

async function exportToObsidianUri(note) {
    const sync = await chrome.storage.sync.get(['vaultPath']);
    
    let vaultName = 'ObsidianVault';
    if (sync.vaultPath) {
        const parts = sync.vaultPath.split(/[/\\]/);
        vaultName = parts.pop() || parts.pop() || vaultName;
    }
    
    const safeTitle = note.title.replace(/[^a-z0-9\s]/gi, '_').trim().substring(0, 50);
    const filepath = `${note.folder}/${safeTitle}`;
    
    let fullMd = `---
tags: [${note.tags.join(', ')}]
source: ${note.videoUrl}
title: "${note.title.replace(/"/g, '\\"')}"
date: ${note.createdAt}
duration: ${note.duration}
---

# ${note.title}

> **Platform**: ${note.platform} | **Captured**: ${note.createdAt} | **Duration**: ${note.duration}

${note.markdown}
`;

    // Windows URL length limits prevent sending massive notes in a single URI.
    // We must chunk the markdown and append it sequentially.
    const chunkSize = 1800; // Safer limit
    const chunks = [];
    let startIndex = 0;
    while (startIndex < fullMd.length) {
        let endIndex = startIndex + chunkSize;
        if (endIndex < fullMd.length) {
            let safeBoundary = fullMd.lastIndexOf('\n\n', endIndex);
            if (safeBoundary <= startIndex) safeBoundary = fullMd.lastIndexOf('\n', endIndex);
            if (safeBoundary <= startIndex) safeBoundary = fullMd.lastIndexOf('. ', endIndex);
            if (safeBoundary <= startIndex) safeBoundary = fullMd.lastIndexOf(' ', endIndex);
            if (safeBoundary > startIndex) endIndex = safeBoundary;
        }
        chunks.push(fullMd.substring(startIndex, endIndex));
        startIndex = endIndex;
    }

    // Execute chunking sequentially in the active tab to prevent overwhelming the protocol handler
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs[0]) {
            chrome.scripting.executeScript({
                target: { tabId: tabs[0].id },
                func: (chunks, vaultName, filepath) => {
                    let i = 0;
                    function sendNextChunk() {
                        if (i >= chunks.length) return;
                        const isFirst = (i === 0);
                        const chunk = chunks[i];
                        
                        // First chunk overwrites/creates the file, subsequent chunks append to it
                        const action = isFirst ? 'overwrite=true' : 'append=true';
                        const uri = `obsidian://new?vault=${encodeURIComponent(vaultName)}&file=${encodeURIComponent(filepath)}&content=${encodeURIComponent(chunk)}&${action}&silent=true`;
                        
                        const a = document.createElement('a');
                        a.href = uri;
                        a.style.display = 'none';
                        document.body.appendChild(a);
                        a.click();
                        setTimeout(() => a.remove(), 100);
                        
                        i++;
                        // Delay 600ms between chunks so Obsidian has time to write to the file
                        setTimeout(sendNextChunk, 600);
                    }
                    sendNextChunk();
                },
                args: [chunks, vaultName, filepath]
            });
        }
    });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'TOGGLE_SIDEBAR') {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0]) {
                chrome.scripting.executeScript({
                    target: { tabId: tabs[0].id },
                    func: () => {
                        const s = document.getElementById('obsidian-sidebar-container');
                        if (s) {
                            s.style.transform = s.style.transform === 'translateX(100%)' ? 'translateX(0)' : 'translateX(100%)';
                        }
                    }
                });
            }
        });
    } else if (msg.type === 'UPLOAD_IMAGE') {
        try {
            // Manually convert data URI to Blob
            const byteString = atob(msg.dataUrl.split(',')[1]);
            const mimeString = msg.dataUrl.split(',')[0].split(':')[1].split(';')[0];
            const ab = new ArrayBuffer(byteString.length);
            const ia = new Uint8Array(ab);
            for (let i = 0; i < byteString.length; i++) {
                ia[i] = byteString.charCodeAt(i);
            }
            const blob = new Blob([ab], { type: mimeString });

            const formData = new FormData();
            formData.append('file', blob, 'screenshot.jpg');

            fetch('https://tmpfiles.org/api/v1/upload', { 
                method: 'POST', 
                body: formData 
            })
            .then(res => res.json())
            .then(data => {
                if (data && data.status === 'success' && data.data && data.data.url) {
                    // tmpfiles.org returns a viewer URL, we need to inject 'dl/' for the direct image
                    const directUrl = data.data.url.replace('tmpfiles.org/', 'tmpfiles.org/dl/');
                    sendResponse({ url: directUrl });
                } else {
                    sendResponse({ error: 'Invalid response from tmpfiles.org' });
                }
            })
            .catch(err => {
                console.error("Background upload error:", err);
                sendResponse({ error: err.toString() });
            });
        } catch (e) {
            console.error("Upload error:", e);
            sendResponse({ error: e.toString() });
        }
        return true; // Keep message channel open for async response
    }
});
