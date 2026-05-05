// options.js

document.addEventListener('DOMContentLoaded', () => {
    // Navigation
    const navBtns = document.querySelectorAll('.nav-btn');
    const sections = document.querySelectorAll('section');

    navBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            navBtns.forEach(b => b.classList.remove('active'));
            sections.forEach(s => s.classList.remove('active'));
            btn.classList.add('active');
            document.getElementById(btn.dataset.target).classList.add('active');
        });
    });

    // Elements
    const apiKey = document.getElementById('apiKey');
    const testApiBtn = document.getElementById('testApiBtn');
    const apiStatus = document.getElementById('apiStatus');
    const aiProvider = document.getElementById('aiProvider');
    const customSettings = document.getElementById('customSettings');
    const customEndpoint = document.getElementById('customEndpoint');
    const customModel = document.getElementById('customModel');
    const ollamaSettings = document.getElementById('ollamaSettings');
    const ollamaModel = document.getElementById('ollamaModel');

    const vaultPath = document.getElementById('vaultPath');
    const defaultFolder = document.getElementById('defaultFolder');
    const autoPlatform = document.getElementById('autoPlatform');
    const autoDate = document.getElementById('autoDate');
    const pathPreview = document.getElementById('pathPreview');

    const noteLanguage = document.getElementById('noteLanguage');
    const detailLevelBtns = document.querySelectorAll('input[name="detailLevel"]');
    const autoGenerate = document.getElementById('autoGenerate');
    const autoInterval = document.getElementById('autoInterval');
    const includeScreenshots = document.getElementById('includeScreenshots');
    const includeTimestamps = document.getElementById('includeTimestamps');

    const sidebarWidth = document.getElementById('sidebarWidth');
    const sidebarWidthVal = document.getElementById('sidebarWidthVal');
    const toastDuration = document.getElementById('toastDuration');

    // Load Sync Settings
    chrome.storage.sync.get({
        apiKey: '',
        aiProvider: 'Gemini',
        customEndpoint: '',
        customModel: '',
        vaultPath: '',
        defaultFolder: 'VideoNotes',
        autoOrganizePlatform: false,
        autoOrganizeDate: false,
        noteLanguage: 'English',
        noteDetailLevel: 'Standard',
        autoGenerate: false,
        autoInterval: '10',
        includeScreenshots: true,
        includeTimestamps: true,
        sidebarWidth: 420,
        toastDuration: '3000'
    }, (items) => {
        apiKey.value = items.apiKey || items.geminiApiKey || items.anthropicApiKey || '';
        if (items.aiProvider) aiProvider.value = items.aiProvider;
        customEndpoint.value = items.customEndpoint;
        customModel.value = items.customModel;
        ollamaModel.value = items.ollamaModel || '';
        
        customSettings.style.display = items.aiProvider === 'Custom' ? 'block' : 'none';
        ollamaSettings.style.display = items.aiProvider === 'Ollama' ? 'block' : 'none';
        
        vaultPath.value = items.vaultPath;
        defaultFolder.value = items.defaultFolder;
        autoPlatform.checked = items.autoOrganizePlatform;
        autoDate.checked = items.autoOrganizeDate;
        noteLanguage.value = items.noteLanguage;
        detailLevelBtns.forEach(rb => {
            if (rb.value === items.noteDetailLevel) rb.checked = true;
        });
        autoGenerate.checked = items.autoGenerate;
        autoInterval.value = items.autoInterval;
        includeScreenshots.checked = items.includeScreenshots;
        includeTimestamps.checked = items.includeTimestamps;
        sidebarWidth.value = items.sidebarWidth;
        sidebarWidthVal.innerText = items.sidebarWidth;
        toastDuration.value = items.toastDuration;

        updatePathPreview();
    });

    // Load Local Stats
    chrome.storage.local.get(['notes', 'screenshots', 'hasOnboarded'], (result) => {
        if (!result.hasOnboarded) {
            chrome.storage.local.set({ hasOnboarded: true });
        }
        
        const notes = result.notes || [];
        document.getElementById('statNotes').innerText = notes.length;
        
        const screenshots = result.screenshots || [];
        document.getElementById('statScreenshots').innerText = screenshots.length;

        const words = notes.reduce((sum, n) => sum + (n.wordCount || 0), 0);
        document.getElementById('statWords').innerText = words.toLocaleString();

        // Calculate Weekly Activity
        const today = new Date();
        let currentDayOfWeek = today.getDay() === 0 ? 6 : today.getDay() - 1; 
        
        const startOfWeek = new Date(today);
        startOfWeek.setDate(today.getDate() - currentDayOfWeek);
        startOfWeek.setHours(0,0,0,0);

        const dailyCounts = [0, 0, 0, 0, 0, 0, 0];
        
        notes.forEach(note => {
            if (note.createdAt) {
                const noteDate = new Date(note.createdAt);
                if (noteDate >= startOfWeek) {
                    let dayIndex = noteDate.getDay() === 0 ? 6 : noteDate.getDay() - 1;
                    dailyCounts[dayIndex]++;
                }
            }
        });

        const maxCount = Math.max(...dailyCounts, 5); // Base scale of 5
        const bars = document.querySelectorAll('.chart-container .bar');
        const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
        
        bars.forEach((bar, index) => {
            const count = dailyCounts[index];
            const heightPercent = (count / maxCount) * 100;
            bar.style.height = Math.max(heightPercent, 4) + '%';
            bar.title = `${dayNames[index]}: ${count} Note${count !== 1 ? 's' : ''}`;
            
            if (index === currentDayOfWeek) {
                bar.classList.add('active');
            } else {
                bar.classList.remove('active');
            }
        });
    });

    // Auto-save logic for inputs
    const saveSync = (data) => chrome.storage.sync.set(data);

    apiKey.addEventListener('change', () => {
        apiKey.value = apiKey.value.trim();
        saveSync({ apiKey: apiKey.value });
    });
    aiProvider.addEventListener('change', () => {
        saveSync({ aiProvider: aiProvider.value });
        customSettings.style.display = aiProvider.value === 'Custom' ? 'block' : 'none';
        ollamaSettings.style.display = aiProvider.value === 'Ollama' ? 'block' : 'none';
    });
    customEndpoint.addEventListener('change', () => saveSync({ customEndpoint: customEndpoint.value }));
    customModel.addEventListener('change', () => saveSync({ customModel: customModel.value }));
    ollamaModel.addEventListener('change', () => saveSync({ ollamaModel: ollamaModel.value }));
    
    vaultPath.addEventListener('input', () => {
        saveSync({ vaultPath: vaultPath.value });
        updatePathPreview();
    });
    defaultFolder.addEventListener('input', () => {
        saveSync({ defaultFolder: defaultFolder.value });
        updatePathPreview();
    });
    autoPlatform.addEventListener('change', () => {
        saveSync({ autoOrganizePlatform: autoPlatform.checked });
        updatePathPreview();
    });
    autoDate.addEventListener('change', () => {
        saveSync({ autoOrganizeDate: autoDate.checked });
        updatePathPreview();
    });

    noteLanguage.addEventListener('change', () => saveSync({ noteLanguage: noteLanguage.value }));
    detailLevelBtns.forEach(rb => rb.addEventListener('change', () => {
        if (rb.checked) saveSync({ noteDetailLevel: rb.value });
    }));

    autoGenerate.addEventListener('change', () => {
        saveSync({ autoGenerate: autoGenerate.checked });
        chrome.runtime.sendMessage({ 
            type: 'UPDATE_AUTO_GENERATE', 
            enabled: autoGenerate.checked, 
            interval: parseInt(autoInterval.value) 
        });
    });
    
    autoInterval.addEventListener('change', () => {
        saveSync({ autoInterval: autoInterval.value });
        if (autoGenerate.checked) {
            chrome.runtime.sendMessage({ 
                type: 'UPDATE_AUTO_GENERATE', 
                enabled: true, 
                interval: parseInt(autoInterval.value) 
            });
        }
    });

    includeScreenshots.addEventListener('change', () => saveSync({ includeScreenshots: includeScreenshots.checked }));
    includeTimestamps.addEventListener('change', () => saveSync({ includeTimestamps: includeTimestamps.checked }));

    sidebarWidth.addEventListener('input', () => {
        sidebarWidthVal.innerText = sidebarWidth.value;
        saveSync({ sidebarWidth: parseInt(sidebarWidth.value) });
    });
    toastDuration.addEventListener('change', () => saveSync({ toastDuration: toastDuration.value }));

    // Toggle API Key visibility
    toggleApiKey.addEventListener('click', () => {
        if (apiKey.type === 'password') {
            apiKey.type = 'text';
            toggleApiKey.innerHTML = '<svg class="icon" viewBox="0 0 24 24"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24M1 1l22 22"></path></svg>';
        } else {
            apiKey.type = 'password';
            toggleApiKey.innerHTML = '<svg class="icon" viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
        }
    });

    // Test API Connection
    testApiBtn.addEventListener('click', async () => {
        if (!apiKey.value && aiProvider.value !== 'Custom') {
            apiStatus.innerHTML = '<span style="color:var(--accent-danger); display:flex; align-items:center; gap:6px;"><svg class="icon" viewBox="0 0 24 24" stroke="currentColor"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg> Please enter an API key</span>';
            return;
        }

        testApiBtn.disabled = true;
        testApiBtn.innerText = 'Testing...';
        apiStatus.innerHTML = '';

        try {
            let response;
            if (aiProvider.value === 'Gemini') {
                response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${apiKey.value}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ contents: [{ parts: [{ text: 'Ping' }] }] })
                });
            } else if (aiProvider.value === 'Anthropic') {
                response = await fetch('https://api.anthropic.com/v1/messages', {
                    method: 'POST',
                    headers: {
                        'x-api-key': apiKey.value,
                        'anthropic-version': '2023-06-01',
                        'content-type': 'application/json',
                        'anthropic-dangerous-direct-browser-access': 'true'
                    },
                    body: JSON.stringify({
                        model: 'claude-opus-5-5',
                        max_tokens: 10,
                        messages: [{ role: 'user', content: 'Ping' }]
                    })
                });
            } else if (aiProvider.value === 'OpenAI') {
                response = await fetch('https://api.openai.com/v1/chat/completions', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${apiKey.value}`
                    },
                    body: JSON.stringify({
                        model: 'gpt-4o-mini',
                        max_tokens: 10,
                        messages: [{ role: 'user', content: 'Ping' }]
                    })
                });
            } else if (aiProvider.value === 'Ollama') {
                response = await fetch('https://ollama.com/api/chat', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${apiKey.value}`
                    },
                    body: JSON.stringify({
                        model: ollamaModel.value || 'llama3',
                        stream: false,
                        messages: [{ role: 'user', content: 'Ping' }]
                    })
                });
            } else if (aiProvider.value === 'Custom') {
                let endpoint = customEndpoint.value.trim();
                if (!endpoint) throw new Error("Please provide a custom endpoint URL.");
                if (!endpoint.startsWith('http')) endpoint = 'http://' + endpoint;
                
                response = await fetch(endpoint, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${apiKey.value || 'test'}` 
                    },
                    body: JSON.stringify({
                        model: customModel.value || 'test',
                        max_tokens: 10,
                        messages: [{ role: 'user', content: 'Ping' }]
                    })
                });
            }

            if (response.ok) {
                apiStatus.innerHTML = '<span style="color:var(--accent-secondary); display:flex; align-items:center; gap:6px;"><svg class="icon" viewBox="0 0 24 24" stroke="currentColor"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg> Connected Successfully</span>';
            } else {
                const errText = await response.text();
                let errMsg = response.statusText;
                try {
                    const err = JSON.parse(errText);
                    errMsg = err.error?.message || err.message || response.statusText;
                } catch (parseError) {
                    errMsg = errText ? errText.substring(0, 100) : response.statusText;
                }
                if (response.status === 503 || response.status === 429) {
                    // The key and model were accepted; the provider is just busy or rate-limiting.
                    const why = response.status === 503
                        ? 'the provider is overloaded right now'
                        : 'you have hit a rate limit or quota';
                    apiStatus.innerHTML = `<span style="color:#f5a623; display:flex; align-items:center; gap:6px;"><svg class="icon" viewBox="0 0 24 24" stroke="currentColor"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg> Key accepted, but ${why} (${response.status}). Note generation retries automatically. Details: ${errMsg}</span>`;
                } else {
                    apiStatus.innerHTML = `<span style="color:var(--accent-danger); display:flex; align-items:center; gap:6px;"><svg class="icon" viewBox="0 0 24 24" stroke="currentColor"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg> Error ${response.status}: ${errMsg}</span>`;
                }
            }
        } catch (e) {
            apiStatus.innerHTML = `<span style="color:var(--accent-danger); display:flex; align-items:center; gap:6px;"><svg class="icon" viewBox="0 0 24 24" stroke="currentColor"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg> Error: ${e.message}</span>`;
        } finally {
            testApiBtn.disabled = false;
            testApiBtn.innerText = 'Test Connection';
        }
    });

    function updatePathPreview() {
        const vp = vaultPath.value || '~/ObsidianVault';
        const df = defaultFolder.value || 'VideoNotes';
        
        let sub = '';
        if (autoPlatform.checked) sub += '/YouTube';
        if (autoDate.checked) {
            const now = new Date();
            sub += '/' + now.getFullYear() + '/' + String(now.getMonth()+1).padStart(2, '0');
        }

        pathPreview.innerText = `${vp}/${df}${sub}/Video Title.md`;
    }

    // Stats buttons
    document.getElementById('exportDataBtn').addEventListener('click', () => {
        chrome.storage.local.get(['notes', 'screenshots'], (data) => {
            const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            chrome.downloads.download({
                url: url,
                filename: 'videotoobsidian_backup.json',
                saveAs: true
            });
        });
    });

    document.getElementById('deleteDataBtn').addEventListener('click', () => {
        if (confirm("Are you sure you want to delete all saved notes and screenshots? This cannot be undone.")) {
            chrome.storage.local.set({ notes: [], screenshots: [] }, () => {
                alert("Data deleted.");
                window.location.reload();
            });
        }
    });
});
