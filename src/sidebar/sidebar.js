// sidebar.js

let currentMarkdown = '';
let currentVideoData = null;

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('sidebarClose').addEventListener('click', () => {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if(tabs[0]) chrome.tabs.sendMessage(tabs[0].id, { type: 'TOGGLE_SIDEBAR' });
        });
    });

    document.getElementById('sidebarGenerate').addEventListener('click', () => {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if(tabs[0]) {
                document.getElementById('progressContainer').style.display = 'block';
                document.getElementById('progressFill').style.width = '0%';
                document.getElementById('sidebarGenerate').disabled = true;
                chrome.tabs.sendMessage(tabs[0].id, { type: 'TRIGGER_FULL_NOTES' });
            }
        });
    });

    async function injectUploadedImage(dataUrl, type) {
        if (!currentMarkdown || !dataUrl) return;
        
        // Show temporary uploading placeholder in preview
        const tempId = 'img_' + Math.random().toString(36).substr(2, 9);
        const tempMd = `\n\n> ⏳ *Uploading ${type}...*\n\n`;
        currentMarkdown += tempMd;
        if (!isEditing) document.getElementById('mdPreview').innerHTML = renderMarkdown(currentMarkdown);

        try {
            // Send to background to bypass CORS
            chrome.runtime.sendMessage({ type: 'UPLOAD_IMAGE', dataUrl: dataUrl }, (response) => {
                if (response && response.url) {
                    currentMarkdown = currentMarkdown.replace(tempMd, `\n\n![${type}](${response.url})\n\n`);
                } else {
                    currentMarkdown = currentMarkdown.replace(tempMd, `\n\n> ❌ *Failed to upload ${type}. Image was copied to clipboard instead.*\n\n`);
                }
                
                if (isEditing) document.getElementById('mdEditor').value = currentMarkdown;
                else document.getElementById('mdPreview').innerHTML = renderMarkdown(currentMarkdown);
            });
        } catch (e) {
            console.error("Upload failed", e);
            currentMarkdown = currentMarkdown.replace(tempMd, `\n\n> ❌ *Failed to upload ${type}. Image was copied to clipboard instead.*\n\n`);
            if (isEditing) document.getElementById('mdEditor').value = currentMarkdown;
            else document.getElementById('mdPreview').innerHTML = renderMarkdown(currentMarkdown);
        }
    }

    document.getElementById('sidebarScreenshot').addEventListener('click', () => {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0]) {
                chrome.tabs.sendMessage(tabs[0].id, { type: 'TRIGGER_SCREENSHOT' }, (response) => {
                    if (response && response.dataUrl && response.timestamp) {
                        injectUploadedImage(response.dataUrl, `Screenshot at ${response.timestamp}`);
                    }
                });
            }
        });
    });

    document.getElementById('sidebarSnip').addEventListener('click', () => {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0]) {
                chrome.tabs.sendMessage(tabs[0].id, { type: 'TRIGGER_SNIP' }, (response) => {
                    if (response && response.dataUrl && response.timestamp) {
                        injectUploadedImage(response.dataUrl, `Snip at ${response.timestamp}`);
                    }
                });
            }
        });
    });

    let isEditing = false;
    document.getElementById('sidebarEdit').addEventListener('click', () => {
        isEditing = !isEditing;
        const btn = document.getElementById('sidebarEdit');
        const preview = document.getElementById('mdPreview');
        const editor = document.getElementById('mdEditor');
        
        if (isEditing) {
            btn.innerText = 'Save Edit';
            preview.style.display = 'none';
            editor.style.display = 'block';
            editor.value = currentMarkdown;
        } else {
            btn.innerText = 'Edit';
            preview.style.display = 'block';
            editor.style.display = 'none';
            currentMarkdown = editor.value;
            preview.innerHTML = renderMarkdown(currentMarkdown);
            
            // Removed automatic export to prevent Obsidian popup spam. User must click "Export to Obsidian" when fully done.
        }
    });

    document.getElementById('exportSidebar').addEventListener('click', () => {
        if (isEditing) {
            currentMarkdown = document.getElementById('mdEditor').value;
        }
        
        if (!currentVideoData || !currentMarkdown) return;
        
        chrome.storage.local.get(['notes'], (res) => {
            // Find the most recent note for this video (since it might have just been generated)
            const notes = res.notes || [];
            const note = notes.find(n => n.title === currentVideoData.title);
            
            if (note) {
                note.markdown = currentMarkdown; // Use the edited markdown
                exportNote(note);
            } else {
                // Fallback direct export
                const tempNote = {
                    title: currentVideoData.title,
                    platform: currentVideoData.platform,
                    videoUrl: currentVideoData.url,
                    createdAt: new Date().toISOString(),
                    duration: currentVideoData.duration,
                    tags: ['video-notes', currentVideoData.platform.toLowerCase()],
                    folder: 'VideoNotes',
                    markdown: currentMarkdown
                };
                exportNote(tempNote);
            }
        });
    });

    // Check context
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if(tabs[0]) {
            chrome.tabs.sendMessage(tabs[0].id, { type: 'GET_META' }, (meta) => {
                if (meta) {
                    currentVideoData = meta;
                    document.querySelector('.title').innerText = meta.title;
                    loadThumbnails(meta.title);
                }
            });
        }
    });

    // Refresh thumbnails periodically
    setInterval(() => {
        if (currentVideoData) loadThumbnails(currentVideoData.title);
    }, 2000);
});

chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'STREAM_PROGRESS') {
        currentMarkdown = msg.fullText;
        document.getElementById('mdPreview').innerHTML = renderMarkdown(currentMarkdown);
        
        const currentW = parseFloat(document.getElementById('progressFill').style.width || 0);
        document.getElementById('progressFill').style.width = Math.min(95, currentW + 2) + '%';
        
    } else if (msg.type === 'STREAM_COMPLETE') {
        currentMarkdown = msg.fullText;
        document.getElementById('mdPreview').innerHTML = renderMarkdown(currentMarkdown);
        document.getElementById('progressFill').style.width = '100%';
        setTimeout(() => {
            document.getElementById('progressContainer').style.display = 'none';
            document.getElementById('sidebarGenerate').disabled = false;
            document.getElementById('exportSidebar').disabled = false;
            document.getElementById('sidebarEdit').style.display = 'inline-block';
        }, 1000);
    }
});

function loadThumbnails(title) {
    chrome.storage.local.get(['screenshots'], (res) => {
        const snaps = (res.screenshots || []).filter(s => s.videoTitle === title);
        const container = document.getElementById('thumbnails');
        container.innerHTML = '';
        snaps.forEach(s => {
            const wrapper = document.createElement('div');
            wrapper.className = 'thumbnail-wrapper';
            
            const img = document.createElement('img');
            img.src = s.dataUrl;
            img.title = s.timestamp;
            
            const delBtn = document.createElement('button');
            delBtn.className = 'thumbnail-delete';
            delBtn.innerHTML = '✕';
            delBtn.title = "Remove image";
            delBtn.onclick = () => {
                // Remove from storage
                chrome.storage.local.get(['screenshots'], (storage) => {
                    const updated = (storage.screenshots || []).filter(item => item.timestamp !== s.timestamp || item.videoTitle !== title);
                    chrome.storage.local.set({ screenshots: updated }, () => {
                        loadThumbnails(title);
                        // Also attempt to remove it from the current note
                        if (currentMarkdown) {
                            // Find and remove the exact image using the timestamp in the alt text
                            const regex = new RegExp(`\\n\\n!\\[(Screenshot|Snip) at ${s.timestamp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]\\(.*?\\)\\n\\n`, 'g');
                            currentMarkdown = currentMarkdown.replace(regex, '');
                            
                            // Also try a fallback without the padding
                            const fallbackRegex = new RegExp(`!\\[(Screenshot|Snip) at ${s.timestamp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]\\(.*?\\)`, 'g');
                            currentMarkdown = currentMarkdown.replace(fallbackRegex, '');
                            
                            if (isEditing) document.getElementById('mdEditor').value = currentMarkdown;
                            else {
                                document.getElementById('mdPreview').innerHTML = renderMarkdown(currentMarkdown);
                            }
                        }
                    });
                });
            };

            wrapper.appendChild(img);
            wrapper.appendChild(delBtn);
            container.appendChild(wrapper);
        });
    });
}

function renderMarkdown(md) {
    if(!md) return '';
    return md
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/^### (.*$)/gim, '<h3>$1</h3>')
        .replace(/^## (.*$)/gim, '<h2>$1</h2>')
        .replace(/^# (.*$)/gim, '<h1>$1</h1>')
        .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
        .replace(/\*(.*?)\*/g, '<em>$1</em>')
        .replace(/`(.*?)`/g, '<code>$1</code>')
        .replace(/```([a-z]*)\n([\s\S]*?)```/gim, '<pre><code class="language-$1">$2</code></pre>')
        .replace(/\[(.*?)\]\((.*?)\)/g, '<a href="$2" target="_blank">$1</a>')
        .replace(/^> (.*$)/gim, '<blockquote>$1</blockquote>')
        .replace(/^- \[ \] (.*$)/gim, '<ul><li><input type="checkbox" disabled> $1</li></ul>')
        .replace(/^- \[x\] (.*$)/gim, '<ul><li><input type="checkbox" disabled checked> $1</li></ul>')
        .replace(/^- (.*$)/gim, '<ul><li>$1</li></ul>')
        .replace(/\n/g, '<br>');
}

function exportNote(note) {
    chrome.storage.sync.get(['vaultPath'], (sync) => {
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

        const chunkSize = 1800;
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
                            
                            const action = isFirst ? 'overwrite=true' : 'append=true';
                            const uri = `obsidian://new?vault=${encodeURIComponent(vaultName)}&file=${encodeURIComponent(filepath)}&content=${encodeURIComponent(chunk)}&${action}&silent=true`;
                            
                            const a = document.createElement('a');
                            a.href = uri;
                            a.style.display = 'none';
                            document.body.appendChild(a);
                            a.click();
                            setTimeout(() => a.remove(), 100);
                            
                            i++;
                            setTimeout(sendNextChunk, 600);
                        }
                        sendNextChunk();
                    },
                    args: [chunks, vaultName, filepath]
                });
            }
        });
    });
}
