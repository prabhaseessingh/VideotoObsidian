// content.js

let focusModeActive = false;
let sidebarActive = false;
let screenshotDescriptions = [];
let isExtensionEnabled = true;

chrome.storage.local.get(['extensionEnabled'], (res) => {
    isExtensionEnabled = res.extensionEnabled !== false;
});

function getVideoElement() {
    return document.querySelector('video');
}

function getPlatform() {
    const host = window.location.hostname;
    if (host.includes('youtube.com')) return 'YouTube';
    if (host.includes('udemy.com')) return 'Udemy';
    if (host.includes('coursera.org')) return 'Coursera';
    return 'Other';
}

async function getYouTubeTranscriptAsync() {
    try {
        // Request transcript directly from the highly privileged background script
        const bgResponse = await new Promise((resolve) => {
            chrome.runtime.sendMessage({ type: 'GET_YT_PLAYER_RESPONSE' }, (response) => {
                if (chrome.runtime.lastError) resolve({ error: chrome.runtime.lastError.message });
                else resolve(response || { error: "Empty response from background" });
            });
        });

        if (bgResponse.error) {
            console.error("Background extraction failed:", bgResponse.error);
        } else if (bgResponse.xml) {
            const parser = new DOMParser();
            const xmlDoc = parser.parseFromString(bgResponse.xml, "text/xml");
            const textNodes = Array.from(xmlDoc.getElementsByTagName('text'));
            
            if (textNodes.length > 0) {
                showToast('Transcript captured invisibly!', 'success');
                return textNodes.map(n => n.textContent.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&')).join(' ');
            }
        }
        
        // METHOD 2: Fallback to raw HTML search if background fails
        let transcriptUrl = null;
        try {
            const htmlResponse = await fetch(window.location.href);
            const html = await htmlResponse.text();
            
            // Look for the exact captionTracks JSON array
            const captionMatch = html.match(/"captionTracks":(\[.*?\])/);
            if (captionMatch) {
                const tracks = JSON.parse(captionMatch[1]);
                if (tracks && tracks.length > 0) {
                    let track = tracks.find(t => t.languageCode && t.languageCode.includes('en')) || tracks[0];
                    transcriptUrl = track.baseUrl;
                }
            }

            // If JSON match fails, try generic URL search
            if (!transcriptUrl) {
                const regex = /"baseUrl":"(https:[^"]+?api\/timedtext[^"]+?)"/g;
                let match;
                const urls = [];
                while ((match = regex.exec(html)) !== null) {
                    let decoded = match[1].replace(/\\u0026/g, '&').replace(/\\\//g, '/');
                    urls.push(decoded);
                }
                if (urls.length > 0) {
                    transcriptUrl = urls.find(u => u.includes('lang=en')) || urls[0];
                }
            }
        } catch (e) {
            console.error("HTML Fallback failed", e);
        }

        // METHOD 3: Page Context Injection (Bypasses fetch blocks by reading the live window object)
        if (!transcriptUrl) {
            transcriptUrl = await new Promise((resolve) => {
                const script = document.createElement('script');
                const eventName = 'VO_TRANSCRIPT_URL_' + Math.random().toString(36).substr(2, 9);
                script.textContent = `
                    (function() {
                        let url = null;
                        try {
                            const tracks = window.ytInitialPlayerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
                            if (tracks && tracks.length > 0) {
                                const enTrack = tracks.find(t => t.languageCode && t.languageCode.includes('en')) || tracks[0];
                                url = enTrack.baseUrl;
                            }
                        } catch(e) {}
                        document.dispatchEvent(new CustomEvent('${eventName}', { detail: url }));
                    })();
                `;
                
                const listener = (e) => {
                    document.removeEventListener(eventName, listener);
                    resolve(e.detail);
                };
                document.addEventListener(eventName, listener);
                document.head.appendChild(script);
                script.remove();
                
                setTimeout(() => {
                    document.removeEventListener(eventName, listener);
                    resolve(null);
                }, 1000);
            });
        }

        // FETCH THE TRANSCRIPT XML (Content Script)
        if (transcriptUrl) {
            const subResponse = await fetch(transcriptUrl);
            if (subResponse.ok) {
                const xmlText = await subResponse.text();
                const parser = new DOMParser();
                const xmlDoc = parser.parseFromString(xmlText, "text/xml");
                const textNodes = Array.from(xmlDoc.getElementsByTagName('text'));
                
                if (textNodes.length > 0) {
                    showToast('Transcript captured invisibly via fallback!', 'success');
                    return textNodes.map(n => n.textContent.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&')).join(' ');
                }
            }
        }
    } catch (e) {
        console.error("Failed to fetch YT transcript via API", e);
    }
    return null;
}

async function extractMetadataAsync() {
    const platform = getPlatform();
    let title = document.title;
    let transcript = "";
    const video = getVideoElement();
    const currentTimestamp = video ? formatTime(video.currentTime) : "00:00:00";
    const duration = video && video.duration ? formatTime(video.duration) : "00:00:00";

    try {
        if (platform === 'YouTube') {
            const titleEl = document.querySelector('h1.ytd-video-primary-info-renderer') || document.querySelector('h1.ytd-watch-metadata');
            if (titleEl) title = titleEl.innerText;
            
            // Try robust API fetch first
            transcript = await getYouTubeTranscriptAsync();
            
            // Fallback to DOM Puppeteering if API fails
            if (!transcript) {
                transcript = await new Promise((resolve) => {
                    const getTranscriptText = () => {
                        // find transcript panel
                        const panels = Array.from(document.querySelectorAll('ytd-engagement-panel-section-list-renderer'));
                        const transcriptPanel = panels.find(p => p.getAttribute('target-id') && p.getAttribute('target-id').toLowerCase().includes('transcript'));
                        
                        if (transcriptPanel) {
                            const container = transcriptPanel.querySelector('#segments-container') || transcriptPanel;
                            
                            // try reading structured segments
                            const textElements = Array.from(container.querySelectorAll('yt-formatted-string, .segment-text, [class*="transcript-segment"]'));
                            if (textElements.length > 5) {
                                return textElements.map(el => el.textContent.trim()).filter(t => t).join('\n');
                            }
                            // fallback to innertext
                            const rawText = (container.innerText || container.textContent || "").trim();
                            if (rawText.length > 100) return rawText;
                        }

                        // fallback: broad dom search
                        const allContainers = document.querySelectorAll('[id*="transcript"], [class*="transcript"], #segments-container');
                        for (let c of allContainers) {
                            const rawText = (c.innerText || "").trim();
                            if (rawText.length > 150 && /0:0[0-9]/.test(rawText)) {
                                return rawText;
                            }
                        }
                        
                        return null;
                    };

                    let existingText = getTranscriptText();
                    if (existingText) {
                        resolve(existingText);
                        return;
                    }

                    // force open transcript panel
                    const expandBtn = document.querySelector('tp-yt-paper-button#expand');
                    if (expandBtn) expandBtn.click();

                    setTimeout(() => {
                        const allClickables = Array.from(document.querySelectorAll('button, yt-chip-cloud-chip-renderer, .yt-spec-button-shape-next, yt-formatted-string, div[role="button"]'));
                        const transcriptBtns = allClickables.filter(b => {
                            const t = (b.textContent || "").trim().toLowerCase();
                            return t === 'transcript' || t === 'show transcript';
                        });

                        for (let btn of transcriptBtns) {
                            if (!btn.closest('ytd-engagement-panel-section-list-renderer')) {
                                btn.click();
                                const children = btn.querySelectorAll('*');
                                children.forEach(c => c.click && c.click());
                            }
                        }

                        // poll for transcript loading
                        let checkCount = 0;
                        const interval = setInterval(() => {
                            let text = getTranscriptText();
                            if (text) {
                                clearInterval(interval);
                                // Clean up UI by closing panel and collapsing description
                                const closeBtn = document.querySelector('ytd-engagement-panel-title-header-renderer button');
                                if (closeBtn) closeBtn.click();
                                const collapseBtn = document.querySelector('tp-yt-paper-button#collapse');
                                if (collapseBtn) collapseBtn.click();
                                resolve(text);
                            }
                            if (++checkCount > 300) { // 30 second timeout for the absolute longest videos
                                clearInterval(interval);
                                resolve(null);
                            }
                        }, 100);
                    }, 400); // Give DOM time to expand description and render chips
                });

                if (transcript) {
                    showToast('Transcript captured automatically!', 'success');
                } else {
                    showToast('No transcript found.', 'error');
                }
            }
        } else if (platform === 'Udemy') {
            const titleEl = document.querySelector('.ud-heading-xl');
            if (titleEl) title = titleEl.innerText;
            const subtitleContainer = document.querySelector('.captions-display--captions-container');
            if (subtitleContainer) transcript = subtitleContainer.innerText;
        } else if (platform === 'Coursera') {
            const titleEl = document.querySelector('.rc-VideoName');
            if (titleEl) title = titleEl.innerText;
            const transEl = document.querySelector('.rc-Transcript');
            if (transEl) transcript = transEl.innerText;
        }
    } catch (e) {
        console.warn('Metadata extraction error', e);
    }

    if (!transcript && video) {
        const tracks = video.querySelectorAll('track[kind="subtitles"], track[kind="captions"]');
        if (tracks.length > 0) {
            transcript = "[Subtitles available but cannot be extracted directly due to CORS/DOM limits]";
        }
    }

    return {
        title,
        platform,
        url: window.location.href,
        transcript: transcript || "",
        currentTimestamp,
        duration,
        screenshots: [],
        screenshotDescriptions
    };
}

function formatTime(seconds) {
    if (!seconds || isNaN(seconds)) return "00:00:00";
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

// -- Toast --
function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.style.cssText = `
        position: fixed;
        bottom: 24px;
        left: 24px;
        background: #12121a;
        border: 1px solid #2a2a3d;
        color: #e8e8f0;
        padding: 12px 20px;
        border-radius: 20px;
        font-family: 'DM Sans', sans-serif;
        font-size: 14px;
        box-shadow: 0 4px 24px rgba(124,106,247,0.15);
        z-index: 999999;
        opacity: 0;
        transform: translateY(8px);
        transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
        display: flex;
        align-items: center;
        gap: 8px;
    `;
    
    let icon = '<svg style="width:16px;height:16px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>';
    if (type === 'success') icon = '<svg style="width:16px;height:16px" viewBox="0 0 24 24" fill="none" stroke="#4ecdc4" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>';
    if (type === 'error') {
        icon = '<svg style="width:16px;height:16px" viewBox="0 0 24 24" fill="none" stroke="#ff6b6b" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>';
        toast.style.borderColor = '#ff6b6b';
    }

    toast.innerHTML = `<span>${icon}</span><span>${message}</span>`;
    document.body.appendChild(toast);

    requestAnimationFrame(() => {
        toast.style.opacity = '1';
        toast.style.transform = 'translateY(0)';
    });

    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(8px)';
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

// -- Resume Playback --
async function setupPlaybackTracking() {
    const video = getVideoElement();
    if (!video) return;

    const urlParams = new URLSearchParams(window.location.search);
    const videoId = urlParams.get('v') || window.location.pathname;

    chrome.storage.local.get(['resumePositions'], (res) => {
        const positions = res.resumePositions || {};
        const savedTime = positions[videoId];

        if (savedTime && savedTime > 30) {
            const toast = document.createElement('div');
            toast.style.cssText = `
                position: fixed; bottom: 24px; left: 24px; background: #12121a;
                border: 1px solid #7c6af7; color: #e8e8f0; padding: 12px 20px;
                border-radius: 20px; font-family: 'DM Sans', sans-serif; font-size: 14px;
                box-shadow: 0 4px 24px rgba(124,106,247,0.25); z-index: 999999;
                display: flex; gap: 12px; align-items: center;
            `;
            toast.innerHTML = `
                <span>Resume from ${formatTime(savedTime)}?</span>
                <button id="vo-resume-btn" style="background:#7c6af7; border:none; border-radius:4px; padding:4px 8px; color:white; cursor:pointer;">Resume</button>
                <button id="vo-dismiss-btn" style="background:transparent; border:1px solid #555570; border-radius:4px; padding:4px 8px; color:#8888aa; cursor:pointer;">Dismiss</button>
            `;
            document.body.appendChild(toast);

            document.getElementById('vo-resume-btn').onclick = () => {
                video.currentTime = savedTime;
                toast.remove();
            };
            document.getElementById('vo-dismiss-btn').onclick = () => toast.remove();
        }
    });

    setInterval(() => {
        if (!isExtensionEnabled) return;
        if (video && !video.paused) {
            try {
                if (!chrome.runtime.id) throw new Error('Context invalidated');
                chrome.storage.local.get(['resumePositions'], (res) => {
                    if (chrome.runtime.lastError) return;
                    const pos = res.resumePositions || {};
                    pos[videoId] = video.currentTime;
                    chrome.storage.local.set({ resumePositions: pos });
                });
            } catch (e) {
                console.warn('Extension reloaded. Please refresh the page.');
            }
        }
    }, 10000);
}

// -- Clipboard Utilities --
async function copyImageToClipboard(dataUrl) {
    try {
        const response = await fetch(dataUrl);
        const blob = await response.blob();
        await navigator.clipboard.write([
            new ClipboardItem({
                [blob.type]: blob
            })
        ]);
        showToast('Image copied to clipboard! Paste it in Obsidian.', 'success');
    } catch (e) {
        console.error("Clipboard copy failed", e);
        showToast('Capture saved, but failed to copy to clipboard.', 'info');
    }
}

// -- Capturing --
function getCanvasWithTimestamp(imgUrl, timestamp) {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);

            // Add timestamp overlay
            ctx.font = 'bold 24px "DM Mono", monospace';
            const text = timestamp;
            const tw = ctx.measureText(text).width;
            const padding = 10;
            const x = canvas.width - tw - padding * 2 - 20;
            const y = canvas.height - 30 - padding * 2 - 20;

            ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
            ctx.beginPath();
            ctx.roundRect(x, y, tw + padding * 2, 30 + padding * 2, 8);
            ctx.fill();

            ctx.fillStyle = '#e8e8f0';
            ctx.fillText(text, x + padding, y + 30 + padding - 4);

            // Compress heavily: max width 800, JPEG quality 0.4
            const scale = Math.min(1, 800 / canvas.width);
            if (scale < 1) {
                const scaledCanvas = document.createElement('canvas');
                scaledCanvas.width = canvas.width * scale;
                scaledCanvas.height = canvas.height * scale;
                const sCtx = scaledCanvas.getContext('2d');
                sCtx.drawImage(canvas, 0, 0, scaledCanvas.width, scaledCanvas.height);
                resolve(scaledCanvas.toDataURL('image/jpeg', 0.4));
            } else {
                resolve(canvas.toDataURL('image/jpeg', 0.4));
            }
        };
        img.src = imgUrl;
    });
}

async function captureTimestampedScreenshot() {
    return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'CAPTURE_VISIBLE_TAB' }, async (response) => {
            if (response && response.dataUrl) {
                const video = getVideoElement();
                const ts = video ? formatTime(video.currentTime) : "00:00:00";
                const dataUrl = await getCanvasWithTimestamp(response.dataUrl, ts);
                
                const meta = await extractMetadataAsync();
                const fileName = `screenshot_${ts.replace(/:/g, '-')}.png`;
                
                const item = {
                    timestamp: ts,
                    dataUrl: dataUrl,
                    fileName: fileName,
                    videoTitle: meta.title,
                    capturedAt: new Date().toISOString()
                };

                chrome.storage.local.get(['screenshots'], (res) => {
                    const snaps = res.screenshots || [];
                    snaps.push(item);
                    chrome.storage.local.set({ screenshots: snaps });
                });

                screenshotDescriptions.push(`[Screenshot at ${ts}] captured.`);
                copyImageToClipboard(dataUrl);
                resolve({ dataUrl, fileName, timestamp: ts });
            } else {
                showToast('Failed to capture screen', 'error');
                resolve(null);
            }
        });
    });
}

function startSnipCapture() {
    return new Promise((resolveSnip) => {
        const overlay = document.createElement('div');
        overlay.style.cssText = `
            position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
            background: rgba(0,0,0,0.3); z-index: 9999999; cursor: crosshair;
        `;
        document.body.appendChild(overlay);

        let startX, startY, isDrawing = false;
        const box = document.createElement('div');
        box.style.cssText = `
            position: absolute; border: 2px dashed #7c6af7; background: rgba(255,255,255,0.1);
            display: none; pointer-events: none;
        `;
        overlay.appendChild(box);

        overlay.onmousedown = (e) => {
            isDrawing = true;
            startX = e.clientX;
            startY = e.clientY;
            box.style.left = startX + 'px';
            box.style.top = startY + 'px';
            box.style.width = '0px';
            box.style.height = '0px';
            box.style.display = 'block';
        };

        overlay.onmousemove = (e) => {
            if (!isDrawing) return;
            const currentX = e.clientX;
            const currentY = e.clientY;
            box.style.left = Math.min(startX, currentX) + 'px';
            box.style.top = Math.min(startY, currentY) + 'px';
            box.style.width = Math.abs(currentX - startX) + 'px';
            box.style.height = Math.abs(currentY - startY) + 'px';
        };

        overlay.onmouseup = (e) => {
            isDrawing = false;
            const rect = box.getBoundingClientRect();
            overlay.remove();

            if (rect.width > 10 && rect.height > 10) {
                chrome.runtime.sendMessage({ type: 'CAPTURE_VISIBLE_TAB' }, (response) => {
                    if (response && response.dataUrl) {
                        const img = new Image();
                        img.onload = async () => {
                            const canvas = document.createElement('canvas');
                            canvas.width = rect.width;
                            canvas.height = rect.height;
                            const ctx = canvas.getContext('2d');
                            
                            // Handle device pixel ratio
                            const dpr = window.devicePixelRatio || 1;
                            ctx.drawImage(img, 
                                rect.left * dpr, rect.top * dpr, rect.width * dpr, rect.height * dpr,
                                0, 0, rect.width, rect.height
                            );
                            
                            // Compress heavily
                            const scale = Math.min(1, 800 / canvas.width);
                            let finalDataUrl;
                            if (scale < 1) {
                                const scaledCanvas = document.createElement('canvas');
                                scaledCanvas.width = canvas.width * scale;
                                scaledCanvas.height = canvas.height * scale;
                                const sCtx = scaledCanvas.getContext('2d');
                                sCtx.drawImage(canvas, 0, 0, scaledCanvas.width, scaledCanvas.height);
                                finalDataUrl = scaledCanvas.toDataURL('image/jpeg', 0.4);
                            } else {
                                finalDataUrl = canvas.toDataURL('image/jpeg', 0.4);
                            }

                            const video = getVideoElement();
                            const ts = video ? formatTime(video.currentTime) : "00:00:00";
                            const fileName = `snip_${ts.replace(/:/g, '-')}.jpg`;

                            const item = {
                                timestamp: ts,
                                dataUrl: finalDataUrl,
                                fileName: fileName,
                                videoTitle: (await extractMetadataAsync()).title,
                                capturedAt: new Date().toISOString()
                            };

                            chrome.storage.local.get(['screenshots'], (res) => {
                                const snaps = res.screenshots || [];
                                snaps.push(item);
                                chrome.storage.local.set({ screenshots: snaps });
                            });

                            screenshotDescriptions.push(`[Snip at ${ts}] captured focused region.`);
                            copyImageToClipboard(finalDataUrl);
                            resolveSnip({ dataUrl: finalDataUrl, fileName, timestamp: ts });
                        };
                        img.src = response.dataUrl;
                    } else {
                        resolveSnip(null);
                    }
                });
            } else {
                resolveSnip(null);
            }
        };
    });
}

// -- Distraction Free Mode --
function toggleFocusMode() {
    focusModeActive = !focusModeActive;
    let styleEl = document.getElementById('vo-focus-style');
    
    if (focusModeActive) {
        if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.id = 'vo-focus-style';
            document.head.appendChild(styleEl);
        }
        
        const css = `
            /* YouTube */
            #secondary, #masthead, .ytp-chrome-top, ytd-watch-next-secondary-results-renderer, #comments, .ytd-display-ad-renderer { display: none !important; }
            ytd-watch-flexy[flexy] #primary.ytd-watch-flexy { max-width: 100% !important; margin: 0 auto !important; }
            /* Udemy */
            .ud-app-loader header, .sidebar-container, [class*="recommendation"] { display: none !important; }
            /* Coursera */
            .rc-GlobalNav, .rc-Footer, .rc-Recommendations { display: none !important; }
        `;
        styleEl.innerHTML = css;
        showToast('Focus Mode Enabled', 'info');

        // Floating exit bar
        const bar = document.createElement('div');
        bar.id = 'vo-exit-focus';
        bar.style.cssText = `
            position: fixed; top: 0; left: 0; width: 100%; height: 4px; background: transparent; z-index: 9999999;
            transition: all 0.3s; display: flex; justify-content: center; align-items: flex-start;
        `;
        const btn = document.createElement('button');
        btn.innerText = 'Exit Focus Mode';
        btn.style.cssText = `
            background: #ff6b6b; color: white; border: none; padding: 8px 16px; border-radius: 0 0 8px 8px;
            font-family: 'DM Sans', sans-serif; cursor: pointer; transform: translateY(-100%); transition: transform 0.2s;
        `;
        bar.appendChild(btn);
        document.body.appendChild(bar);

        bar.onmouseenter = () => btn.style.transform = 'translateY(0)';
        bar.onmouseleave = () => btn.style.transform = 'translateY(-100%)';
        btn.onclick = () => toggleFocusMode();

    } else {
        if (styleEl) styleEl.remove();
        const bar = document.getElementById('vo-exit-focus');
        if (bar) bar.remove();
        showToast('Focus Mode Disabled', 'info');
    }
}

// -- Split View --
function toggleSidebar() {
    sidebarActive = !sidebarActive;
    let sidebar = document.getElementById('vo-sidebar-frame');
    
    if (sidebarActive) {
        if (!sidebar) {
            sidebar = document.createElement('iframe');
            sidebar.id = 'vo-sidebar-frame';
            sidebar.src = chrome.runtime.getURL('src/sidebar/sidebar.html');
            sidebar.style.cssText = `
                position: fixed; top: 0; right: -420px; width: 420px; height: 100vh;
                border: none; border-left: 1px solid #2a2a3d; z-index: 9999998;
                transition: right 0.3s cubic-bezier(0.4, 0, 0.2, 1);
                box-shadow: -4px 0 24px rgba(0,0,0,0.5);
            `;
            document.body.appendChild(sidebar);
            
            // Resize handle
            const handle = document.createElement('div');
            handle.id = 'vo-sidebar-handle';
            handle.style.cssText = `
                position: fixed; top: 0; right: 418px; width: 4px; height: 100vh;
                cursor: col-resize; z-index: 9999999; transition: right 0.3s;
            `;
            document.body.appendChild(handle);

            let isResizing = false;
            handle.onmousedown = () => isResizing = true;
            window.onmousemove = (e) => {
                if (!isResizing) return;
                let w = window.innerWidth - e.clientX;
                w = Math.max(320, Math.min(w, 600));
                sidebar.style.width = w + 'px';
                handle.style.right = (w - 2) + 'px';
                document.body.style.marginRight = w + 'px';
            };
            window.onmouseup = () => isResizing = false;
        }

        setTimeout(() => {
            document.getElementById('vo-sidebar-frame').style.right = '0';
            document.getElementById('vo-sidebar-handle').style.right = '418px';
            document.body.style.marginRight = '420px';
            document.body.style.transition = 'margin-right 0.3s cubic-bezier(0.4, 0, 0.2, 1)';
        }, 10);
    } else {
        if (sidebar) {
            sidebar.style.right = '-' + sidebar.style.width;
            const handle = document.getElementById('vo-sidebar-handle');
            if (handle) handle.style.right = '-' + sidebar.style.width;
            document.body.style.marginRight = '0';
        }
    }
}

// -- Hotkeys --
document.addEventListener('keydown', (e) => {
    if (!isExtensionEnabled) return;
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.isComposing) return;

    if (e.altKey) {
        switch (e.key.toLowerCase()) {
            case 'n':
                e.preventDefault();
                extractMetadataAsync().then(meta => {
                    chrome.runtime.sendMessage({ type: 'GENERATE_NOTES', videoData: meta });
                    showToast('Generating notes...');
                });
                break;
            case 's':
                e.preventDefault();
                captureTimestampedScreenshot();
                break;
            case 'x':
                e.preventDefault();
                startSnipCapture();
                break;
            case 'p':
                e.preventDefault();
                toggleFocusMode();
                break;
            case 'v':
                e.preventDefault();
                toggleSidebar();
                break;
            case '[':
            case ']':
                e.preventDefault();
                const video = getVideoElement();
                if (video) {
                    video.currentTime += (e.key === '[' ? -10 : 10);
                }
                break;
        }
    }
});

// -- Message Listener --
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'EXTENSION_TOGGLED') {
        isExtensionEnabled = msg.enabled;
        if (!isExtensionEnabled) {
            if (sidebarActive) toggleSidebar();
            if (focusModeActive) toggleFocusMode();
            const guide = document.getElementById('vo-hotkey-guide');
            if (guide) guide.style.display = 'none';
        } else {
            const guide = document.getElementById('vo-hotkey-guide');
            if (guide) guide.style.display = 'flex';
        }
        return;
    }

    if (!isExtensionEnabled) return;

    if (msg.type === 'TRIGGER_FULL_NOTES') {
        extractMetadataAsync().then(meta => {
            chrome.runtime.sendMessage({ type: 'GENERATE_NOTES', videoData: meta });
            showToast('Generating notes...');
        });
    } else if (msg.type === 'STREAM_STATUS') {
        showToast(msg.text);
    } else if (msg.type === 'TOGGLE_SIDEBAR') {
        toggleSidebar();
    } else if (msg.type === 'TOGGLE_FOCUS') {
        toggleFocusMode();
    } else if (msg.type === 'GET_META') {
        extractMetadataAsync().then(meta => sendResponse(meta));
        return true; // Keep the message channel open for async response
    } else if (msg.type === 'TRIGGER_SCREENSHOT') {
        captureTimestampedScreenshot().then(res => sendResponse(res));
        return true;
    } else if (msg.type === 'TRIGGER_SNIP') {
        startSnipCapture().then(res => sendResponse(res));
        return true;
    }
});

// Init
setTimeout(() => {
    setupPlaybackTracking();

    if (!isExtensionEnabled) return;

    // Hotkey Guide
    const guide = document.createElement('div');
    guide.id = 'vo-hotkey-guide';
    guide.innerHTML = '<svg style="width:20px;height:20px;color:#8888aa;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2" ry="2"></rect><path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M8 12h.01M12 12h.01M16 12h.01M7 16h10"></path></svg>';
    guide.style.cssText = `
        position: fixed; bottom: 24px; right: 24px; font-size: 20px;
        background: #12121a; border: 1px solid #2a2a3d; border-radius: 50%;
        width: 36px; height: 36px; display: flex; align-items: center; justify-content: center;
        cursor: help; z-index: 999998; box-shadow: 0 4px 12px rgba(0,0,0,0.5);
    `;
    
    const tooltip = document.createElement('div');
    tooltip.innerHTML = `
        <strong>Hotkeys</strong><br>
        Alt+N: Generate Notes<br>
        Alt+S: Screenshot<br>
        Alt+X: Snip Tool<br>
        Alt+P: Focus Mode<br>
        Alt+V: Split View<br>
        Alt+[: Rewind 10s<br>
        Alt+]: Forward 10s
    `;
    tooltip.style.cssText = `
        position: absolute; bottom: 44px; right: 0; background: #1a1a26; color: #e8e8f0;
        padding: 12px; border-radius: 8px; border: 1px solid #2a2a3d;
        font-family: 'DM Mono', monospace; font-size: 11px; white-space: nowrap;
        opacity: 0; pointer-events: none; transition: opacity 0.2s;
    `;
    guide.appendChild(tooltip);
    
    guide.onmouseenter = () => tooltip.style.opacity = '1';
    guide.onmouseleave = () => tooltip.style.opacity = '0';
    
    document.body.appendChild(guide);
}, 2000);
