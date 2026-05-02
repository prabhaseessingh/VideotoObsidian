<div align="center">
  <img src="icons/icon128.png" alt="VideoToObsidian Logo" width="120" height="120" />
  <h1>VideoToObsidian</h1>
  <p><b>The ultimate bridge between video learning and your personal knowledge base.</b></p>

  <!-- Badges -->
  <p>
    <img src="https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black" alt="JavaScript" />
    <img src="https://img.shields.io/badge/HTML5-E34F26?style=for-the-badge&logo=html5&logoColor=white" alt="HTML5" />
    <img src="https://img.shields.io/badge/CSS3-1572B6?style=for-the-badge&logo=css3&logoColor=white" alt="CSS3" />
    <img src="https://img.shields.io/badge/Manifest_V3-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Manifest V3" />
    <img src="https://img.shields.io/badge/Obsidian-483699?style=for-the-badge&logo=obsidian&logoColor=white" alt="Obsidian" />
  </p>
</div>

---

**VideoToObsidian** is a highly-engineered, zero-dependency Chrome Extension built to seamlessly bridge the gap between digital video consumption and structured note-taking. It instantly transforms educational video context (from YouTube, Udemy, Coursera, and standard HTML5 players) into beautifully formatted Markdown, injecting it directly into your local Obsidian vault using deep linking.

## 🚀 The Problem & The Solution

**The Problem:** Most web-clippers rely heavily on fragile DOM scraping (clicking buttons or reading `div` elements). When platforms like YouTube deploy A/B tests or change their Shadow DOM structure, these extensions instantly break. Furthermore, browser extensions face strict Cross-Origin Resource Sharing (CORS) blocks when trying to upload media or ping external LLM APIs from within a video page.

**The Solution:** VideoToObsidian bypasses the UI layer entirely. It uses a **Page Context Injection** architecture to securely extract underlying video data objects directly from the browser's `window` memory. It delegates all heavy lifting (CORS-restricted image uploads, external AI API calls) to an isolated **Manifest V3 Background Service Worker**, ensuring an unbreakable, high-performance capture pipeline.

## 👨‍💻 Tech Stack & Architecture

This project was built from the ground up without heavy frameworks to ensure maximum performance, zero bloat, and deep integration with Chrome's native APIs.

* **Core:** Pure Vanilla JavaScript (ES6+), HTML5, CSS3.
* **Architecture:** Chrome Extension Manifest V3.
* **State Management:** `chrome.storage.local` and `chrome.storage.sync`.
* **Communication:** Asynchronous Message Passing (`chrome.runtime.sendMessage`, `chrome.tabs.sendMessage`).
* **Design System:** Custom CSS-variable driven design system, responsive flexbox/grid layouts, and native UI components.

## 🏆 Key Technical Achievements (For Developers)

* **Resilient Context Engine (Memory Extraction):** Designed a multi-layered analysis loop that injects a privileged script into the "main world" of the webpage. This intercepts raw JSON objects (like `ytInitialPlayerResponse`) before the UI renders, making the extension immune to frontend layout changes.
* **Service Worker Delegation & CORS Bypass:** Engineered a robust background service worker pattern. When the content script captures a screenshot or extracts context, it passes the payload to the background worker. The worker securely processes third-party API requests (LLMs, image hosting) without triggering the browser's strict CORS policies.
* **Direct Protocol Injection:** Formats complex AI responses into clean Markdown, appends YAML frontmatter/tags, and uses the `obsidian://new` URI protocol to trigger OS-level deep linking—pushing files directly to the local file system without a backend server.
* **Bring Your Own AI (BYOK):** Built an extensible, agnostic API router that seamlessly connects to Gemini, Anthropic, OpenAI, or local Ollama endpoints based on user configuration.

## ✨ Core User Features

* 🧠 **AI-Powered Comprehension:** Automatically process 10+ hour courses and generate highly structured, context-aware notes tailored to your learning style.
* 📸 **Integrated Snipping Tool:** Bypass standard limitations to capture custom screen regions or full HTML5 video frames, automatically embedding them as Markdown image links (`![image](url)`).
* 🧘 **Cinematic Focus Mode:** Eliminates sidebar distractions, comments, and recommended videos with a custom CSS overlay, keeping you locked into the educational content.
* ⌨️ **Keyboard Navigation:** Fully optimized for power-users with customizable hotkeys for note generation, screenshots, and playback control.

## ⚙️ Installation & Usage

1. **Clone** or download this repository to your local machine.
2. Navigate to `chrome://extensions/` in your Chrome browser.
3. Toggle **Developer mode** on in the top right corner.
4. Click **Load unpacked** and select the `VideotoObsidian` directory.
5. Click the extension icon to open the **Options menu**.
6. Set your **AI Provider / API Key** and your **Obsidian Vault Name**.

## 📄 License

This project is open-source and available under the [MIT License](LICENSE).
