// popup.js

let allNotes = [];
let currentFilter = 'All';

document.addEventListener('DOMContentLoaded', () => {
    // Tab switching
    const tabBtns = document.querySelectorAll('.tab-btn');
    const sections = document.querySelectorAll('section');
    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            tabBtns.forEach(b => b.classList.remove('active'));
            sections.forEach(s => s.classList.remove('active'));
            btn.classList.add('active');
            document.getElementById(btn.dataset.target).classList.add('active');
        });
    });

    // Settings btn
    document.getElementById('settingsBtn').addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'OPEN_OPTIONS' });
    });

    // Extension toggle
    const extensionToggle = document.getElementById('extensionToggle');
    if (extensionToggle) {
        chrome.storage.local.get(['extensionEnabled'], (res) => {
            extensionToggle.checked = res.extensionEnabled !== false;
        });
        extensionToggle.addEventListener('change', () => {
            chrome.storage.local.set({ extensionEnabled: extensionToggle.checked });
            chrome.tabs.query({}, (tabs) => {
                for (let tab of tabs) {
                    chrome.tabs.sendMessage(tab.id, { type: 'EXTENSION_TOGGLED', enabled: extensionToggle.checked }).catch(() => {});
                }
            });
        });
    }

    // Load data
    loadNotes();
    checkContext();

    // Notes tab: Search & Filter
    const searchInput = document.getElementById('searchInput');
    let searchTimeout;
    searchInput.addEventListener('input', () => {
        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(renderNotes, 200);
    });

    const filters = document.querySelectorAll('.filter-pill');
    filters.forEach(btn => {
        btn.addEventListener('click', () => {
            filters.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            currentFilter = btn.dataset.filter;
            renderNotes();
        });
    });

    // Capture tab actions
    document.getElementById('generateBtn').addEventListener('click', () => {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0]) {
                const btn = document.getElementById('generateBtn');
                btn.disabled = true;
                btn.querySelector('.btn-text').innerText = 'Starting...';
                btn.querySelector('.spinner').style.display = 'block';
                document.getElementById('progressContainer').style.display = 'block';
                document.getElementById('progressFill').style.width = '0%';
                
                chrome.tabs.sendMessage(tabs[0].id, { type: 'TRIGGER_FULL_NOTES' });
            }
        });
    });

    document.getElementById('capScreenshot').addEventListener('click', () => {
        sendToContent({ type: 'TRIGGER_SCREENSHOT' });
        window.close();
    });
    
    document.getElementById('capSnip').addEventListener('click', () => {
        sendToContent({ type: 'TRIGGER_SNIP' });
        window.close();
    });

    document.getElementById('capSplit').addEventListener('click', () => {
        sendToContent({ type: 'TOGGLE_SIDEBAR' });
        window.close();
    });

    document.getElementById('capFocus').addEventListener('click', () => {
        sendToContent({ type: 'TOGGLE_FOCUS' });
        window.close();
    });

    // Quick Settings
    const quickLanguage = document.getElementById('quickLanguage');

    chrome.storage.sync.get(['noteLanguage'], (res) => {
        if (res.noteLanguage) quickLanguage.value = res.noteLanguage;
    });

    quickLanguage.addEventListener('change', () => {
        chrome.storage.sync.set({ noteLanguage: quickLanguage.value });
    });
});

function sendToContent(msg, callback) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs[0]) {
            chrome.tabs.sendMessage(tabs[0].id, msg, callback);
        }
    });
}

function checkContext() {
    sendToContent({ type: 'GET_META' }, (meta) => {
        if (meta) {
            document.getElementById('ctxPlatform').innerText = meta.platform;
            let badgeClass = 'badge-other';
            if(meta.platform === 'YouTube') badgeClass = 'badge-youtube';
            if(meta.platform === 'Udemy') badgeClass = 'badge-udemy';
            if(meta.platform === 'Coursera') badgeClass = 'badge-coursera';
            document.getElementById('ctxPlatform').className = `platform-badge ${badgeClass}`;
            document.getElementById('ctxTitle').innerText = meta.title;
        } else {
            document.getElementById('ctxTitle').innerText = 'No video detected';
            document.getElementById('generateBtn').disabled = true;
        }
    });
}

// Listen for streaming progress
chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'STREAM_PROGRESS') {
        const text = document.getElementById('progressText');
        text.innerText = msg.chunk.trim() || '...';
        // Approximate progress bar (just visual feedback)
        const currentW = parseFloat(document.getElementById('progressFill').style.width || 0);
        const newW = Math.min(95, currentW + (Math.random() * 2));
        document.getElementById('progressFill').style.width = newW + '%';
    } else if (msg.type === 'STREAM_COMPLETE') {
        document.getElementById('progressFill').style.width = '100%';
        document.getElementById('progressText').innerText = 'Done!';
        setTimeout(() => {
            document.getElementById('progressContainer').style.display = 'none';
            const btn = document.getElementById('generateBtn');
            btn.disabled = false;
            btn.querySelector('.btn-text').innerText = '🧠 Generate Notes';
            btn.querySelector('.spinner').style.display = 'none';
            loadNotes();
            // Switch to notes tab
            document.querySelector('[data-target="tab-notes"]').click();
        }, 1000);
    } else if (msg.type === 'STREAM_STATUS') {
        document.getElementById('progressText').innerText = msg.text;
    } else if (msg.type === 'STREAM_ERROR') {
        const errDisp = document.getElementById('errorDisplay');
        errDisp.innerText = 'Error: ' + msg.error;
        errDisp.style.display = 'block';
        
        const btn = document.getElementById('generateBtn');
        btn.disabled = false;
        btn.querySelector('.btn-text').innerText = '🧠 Generate Notes';
        btn.querySelector('.spinner').style.display = 'none';
        document.getElementById('progressContainer').style.display = 'none';
    }
});

function loadNotes() {
    chrome.storage.local.get(['notes'], (result) => {
        allNotes = result.notes || [];
        // Sort newest first
        allNotes.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        renderNotes();
    });
}

function renderNotes() {
    const list = document.getElementById('notesList');
    const empty = document.getElementById('emptyState');
    list.innerHTML = '';
    
    const query = document.getElementById('searchInput').value.toLowerCase();
    
    let filtered = allNotes.filter(n => {
        if (currentFilter !== 'All' && n.platform !== currentFilter) return false;
        if (query) {
            const titleMatch = n.title.toLowerCase().includes(query);
            const mdMatch = n.markdown.toLowerCase().includes(query);
            const tagMatch = n.tags.join(' ').includes(query);
            return titleMatch || mdMatch || tagMatch;
        }
        return true;
    });

    if (filtered.length === 0) {
        empty.style.display = 'block';
    } else {
        empty.style.display = 'none';
        filtered.forEach(note => {
            const card = document.createElement('div');
            card.className = 'note-card';
            
            let badgeClass = 'badge-other';
            if(note.platform === 'YouTube') badgeClass = 'badge-youtube';
            if(note.platform === 'Udemy') badgeClass = 'badge-udemy';
            if(note.platform === 'Coursera') badgeClass = 'badge-coursera';

            const date = new Date(note.createdAt).toLocaleDateString();
            
            let displayTitle = note.title;
            if (query && displayTitle.toLowerCase().includes(query)) {
                const regex = new RegExp(`(${query})`, 'gi');
                displayTitle = displayTitle.replace(regex, '<mark>$1</mark>');
            }

            card.innerHTML = `
                <div class="platform-badge ${badgeClass}">${note.platform}</div>
                <div class="note-title">${displayTitle}</div>
                <div class="note-meta" style="display:flex; gap:8px; align-items:center;">
                    <span style="display:flex; align-items:center; gap:4px;"><svg class="icon" style="width:12px;height:12px" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg> ${date}</span>
                    <span style="display:flex; align-items:center; gap:4px;"><svg class="icon" style="width:12px;height:12px" viewBox="0 0 24 24"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg> ${note.wordCount} words</span>
                    <span style="display:flex; align-items:center; gap:4px;"><svg class="icon" style="width:12px;height:12px" viewBox="0 0 24 24"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg> ${note.folder}</span>
                </div>
                <div class="md-preview">${renderMarkdown(note.markdown)}</div>
                <div class="note-actions">
                    <button class="card-action-btn" title="Export" data-action="export" data-id="${note.id}"><svg class="icon" style="width:14px;height:14px" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg></button>
                    <button class="card-action-btn" title="Duplicate" data-action="duplicate" data-id="${note.id}"><svg class="icon" style="width:14px;height:14px" viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg></button>
                    <button class="card-action-btn" title="Delete" data-action="delete" data-id="${note.id}"><svg class="icon" style="width:14px;height:14px" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg></button>
                </div>
            `;
            
            card.addEventListener('click', (e) => {
                if(e.target.closest('.card-action-btn')) return;
                card.classList.toggle('expanded');
            });

            list.appendChild(card);
        });

        // Bind action buttons
        document.querySelectorAll('.card-action-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const action = btn.dataset.action;
                const id = btn.dataset.id;
                const note = allNotes.find(n => n.id === id);
                if (!note) return;

                if (action === 'delete') {
                    if(confirm('Delete this note?')) {
                        allNotes = allNotes.filter(n => n.id !== id);
                        chrome.storage.local.set({ notes: allNotes }, renderNotes);
                    }
                } else if (action === 'export') {
                    exportNote(note);
                } else if (action === 'duplicate') {
                    const dup = JSON.parse(JSON.stringify(note));
                    dup.id = crypto.randomUUID();
                    dup.title = "Copy of " + dup.title;
                    dup.createdAt = new Date().toISOString();
                    allNotes.unshift(dup);
                    chrome.storage.local.set({ notes: allNotes }, renderNotes);
                }
            });
        });
    }
}

function renderMarkdown(md) {
    if(!md) return '';
    let html = md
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
    return html;
}

function exportNote(note) {
    let fullMd = `---
tags: [${note.tags.join(', ')}]
source: ${note.videoUrl}
title: ${note.title}
date: ${note.createdAt}
duration: ${note.duration}
---

# ${note.title}

> **Platform**: ${note.platform} | **Captured**: ${note.createdAt} | **Duration**: ${note.duration}

${note.markdown}
`;

    const blob = new Blob([fullMd], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    
    // Clean filename
    const safeTitle = note.title.replace(/[^a-z0-9]/gi, '_').substring(0, 50);
    const filename = `${note.folder}/${safeTitle}.md`;

    chrome.downloads.download({
        url: url,
        filename: filename,
        saveAs: false
    });
}
