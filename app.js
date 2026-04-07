// State & constants
let hfApiKey = localStorage.getItem('hf_api_key') || '';
let hfChatHistory = [];
const HF_MODEL = 'openai/gpt-oss-120b';
const HF_API_BASE = 'https://router.huggingface.co/v1/chat/completions';
const FLUX_MODEL = 'black-forest-labs/FLUX.1-schnell';
const FLUX_API_URL = `https://router.huggingface.co/hf-inference/models/${FLUX_MODEL}`;

let supabaseClient = null;

async function loadEnv() {
    try {
        const response = await fetch('.env');
        const text = await response.text();
        const env = {};
        text.split('\n').forEach(line => {
            const [key, val] = line.split('=');
            if (key && val) env[key.trim()] = val.trim();
        });
        return env;
    } catch (e) {
        console.warn('Could not load .env file. Please ensure you are running on a local web server.', e);
        return {};
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    // Load Env and Init Supabase
    const env = await loadEnv();
    if (env.SUPABASE_URL && env.SUPABASE_ANON_KEY && typeof window.supabase !== 'undefined') {
        supabaseClient = window.supabase.createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
    } else {
        console.warn("Supabase credentials not found or Supabase library not loaded.");
    }

    // Initialization
    const apiKeyInput = document.getElementById('hf-api-key');
    if (hfApiKey) {
        apiKeyInput.value = hfApiKey;
    }

    // Configure marked.js
    if (typeof marked !== 'undefined') {
        marked.setOptions({
            breaks: true,
            gfm: true
        });
    }

    // Elements
    const navItems = document.querySelectorAll('.nav-item');
    const viewContainers = document.querySelectorAll('.view-container');
    const saveKeyBtn = document.getElementById('save-hf-key');
    
    // Chat Elements
    const hfUserInput = document.getElementById('hf-user-input');
    const hfSendBtn = document.getElementById('hf-send-btn');
    const hfMessages = document.getElementById('hf-messages');
    const clearHfChatBtn = document.getElementById('clear-hf-chat');

    // Image Gen Elements
    const imgPrompt = document.getElementById('img-prompt');
    const imgGenerateBtn = document.getElementById('img-generate-btn');
    const imgSteps = document.getElementById('img-steps');
    const imgSeed = document.getElementById('img-seed');
    const imgOutput = document.getElementById('img-output');
    const imgActions = document.getElementById('img-actions');
    const imgDownload = document.getElementById('img-download');

    // Load Chat History from Supabase
    async function loadChatHistory() {
        if (!supabaseClient) return;
        
        try {
            const { data, error } = await supabaseClient
                .from('chat_messages')
                .select('*')
                .order('created_at', { ascending: true });
                
            if (error) throw error;

            if (data && data.length > 0) {
                hfMessages.innerHTML = ''; // Clear default welcome
                hfChatHistory = [];
                
                data.forEach(msg => {
                    appendMessage(msg.role, msg.content);
                    hfChatHistory.push({ role: msg.role, content: msg.content });
                });
            }
        } catch (err) {
            console.error("Error loading chat history:", err);
            showNotification('Error loading chat history from Supabase', 'error');
        }
    }
    
    // Initial Load
    await loadChatHistory();

    // Sidebar navigation logic
    navItems.forEach(item => {
        item.addEventListener('click', () => {
            const targetId = item.getAttribute('data-target');
            
            // Update active nav
            navItems.forEach(nav => nav.classList.remove('active'));
            item.classList.add('active');

            // Update views
            viewContainers.forEach(view => {
                if (view.id === targetId) {
                    view.classList.remove('hidden');
                    // small timeout for display:block to apply before animation class
                    setTimeout(() => view.classList.add('active'), 10);
                } else {
                    view.classList.add('hidden');
                    view.classList.remove('active');
                }
            });
        });
    });

    // HF Key Save
    saveKeyBtn.addEventListener('click', () => {
        const key = apiKeyInput.value.trim();
        if (key) {
            hfApiKey = key;
            localStorage.setItem('hf_api_key', key);
            showNotification('API Key saved successfully!', 'success');
        } else {
            showNotification('Please enter a valid API key.', 'error');
        }
    });

    // GPT-OSS-120B Chat logic
    hfUserInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendHfMessage();
        }
    });

    hfUserInput.addEventListener('input', function() {
        this.style.height = 'auto';
        this.style.height = (this.scrollHeight) + 'px';
        if (this.value === '') {
            this.style.height = 'auto';
        }
    });

    hfSendBtn.addEventListener('click', sendHfMessage);

    clearHfChatBtn.addEventListener('click', async () => {
        if (supabaseClient && confirm('Are you sure you want to clear your chat history from the database?')) {
            try {
                // Delete all rows by using a condition that matches everything
                const { error } = await supabaseClient.from('chat_messages').delete().neq('role', 'none');
                if (error) throw error;
            } catch (err) {
                console.error("Error clearing chat from Supabase:", err);
                showNotification('Error clearing chat history', 'error');
                return;
            }
        } else if (!supabaseClient) {
            if (!confirm('Clear local chat history?')) return;
        }

        hfChatHistory = [];
        hfMessages.innerHTML = `
            <div class="message assistant">
                <div class="message-content">🗑️ Chat cleared!</div>
            </div>
        `;
    });

    async function sendHfMessage() {
        const text = hfUserInput.value.trim();
        if (!text) return;
        if (!hfApiKey) {
            showNotification('Please set your Hugging Face API key in the sidebar.', 'error');
            return;
        }

        // Reset input
        hfUserInput.value = '';
        hfUserInput.style.height = 'auto';

        // Append user bubble
        appendMessage('user', text);
        
        // Update history
        hfChatHistory.push({ role: 'user', content: text });

        // Insert user message to Supabase
        if (supabaseClient) {
            try {
                const { error } = await supabaseClient.from('chat_messages').insert([{ role: 'user', content: text }]);
                if (error) throw error;
            } catch(e) {
                console.error("Error saving user message to Supabase", e);
            }
        }

        // Show loading
        const typingId = 'typing-' + Date.now();
        const typingHtml = `<div id="${typingId}" class="message assistant"><div class="typing-indicator"><span></span><span></span><span></span></div></div>`;
        hfMessages.insertAdjacentHTML('beforeend', typingHtml);
        scrollToBottom();

        try {
            const reply = await callHfApi(hfChatHistory);
            
            // Remove loading
            document.getElementById(typingId)?.remove();
            
            // Append assistant response
            appendMessage('assistant', reply);
            hfChatHistory.push({ role: 'assistant', content: reply });

            // Insert assistant message to Supabase
            if (supabaseClient) {
                try {
                    const { error } = await supabaseClient.from('chat_messages').insert([{ role: 'assistant', content: reply }]);
                    if (error) throw error;
                } catch(e) {
                    console.error("Error saving assistant message to Supabase", e);
                }
            }
        } catch (error) {
            document.getElementById(typingId)?.remove();
            showNotification(error.message || 'Error communicating with API', 'error');
        }
    }

    function appendMessage(role, content) {
        let htmlContent = content;
        if (role === 'assistant') {
            htmlContent = marked.parse(content);
        }

        const div = document.createElement('div');
        div.className = `message ${role}`;
        div.innerHTML = `<div class="message-content">${htmlContent}</div>`;
        hfMessages.appendChild(div);

        if (role === 'assistant') {
            // Apply Prism highlighting
            div.querySelectorAll('pre code').forEach((block) => {
                Prism.highlightElement(block);
            });
        }
        scrollToBottom();
    }

    function scrollToBottom() {
        hfMessages.scrollTop = hfMessages.scrollHeight;
    }

    async function callHfApi(history) {
        const response = await fetch(HF_API_BASE, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${hfApiKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                model: HF_MODEL,
                messages: [
                    { role: 'system', content: 'You are a helpful AI assistant. Return responses in markdown format.' },
                    ...history
                ],
                max_tokens: 2048,
                temperature: 0.7,
                stream: false
            })
        });

        if (!response.ok) {
            const errorData = await response.json().catch(() => ({}));
            throw new Error(errorData.error || `HTTP Error ${response.status}`);
        }

        const data = await response.json();
        return data.choices[0].message.content;
    }

    // FLUX.1-schnell Image Generation logic
    imgGenerateBtn.addEventListener('click', generateImage);
    
    imgPrompt.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.ctrlKey) {
            e.preventDefault();
            generateImage();
        }
    });

    function setImgLoading(isLoading) {
        if (isLoading) {
            imgGenerateBtn.disabled = true;
            imgGenerateBtn.innerHTML = `<div class="btn-spinner"></div><span>Generating...</span>`;
            
            imgOutput.innerHTML = `
                <div class="flux-loader">
                    <div class="flux-bar"></div>
                    <div class="flux-bar"></div>
                    <div class="flux-bar"></div>
                    <div class="flux-bar"></div>
                </div>
                <p>Synthesizing image...</p>
            `;
            imgOutput.className = 'img-output-placeholder';
            imgActions.classList.add('hidden');
        } else {
            imgGenerateBtn.disabled = false;
            imgGenerateBtn.innerHTML = `
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
                <span>Generate Image</span>
            `;
        }
    }

    async function generateImage() {
        const prompt = imgPrompt.value.trim();
        if (!prompt) {
            showNotification('Please enter an image description.', 'error');
            return;
        }
        if (!hfApiKey) {
            showNotification('Please set your Hugging Face API key in the sidebar.', 'error');
            return;
        }

        const steps = imgSteps.value;
        const seed = imgSeed.value;

        setImgLoading(true);

        const requestBody = {
            inputs: prompt,
            parameters: {
                num_inference_steps: parseInt(steps)
            }
        };

        if (seed !== '') {
            requestBody.parameters.seed = parseInt(seed);
        }

        try {
            const response = await fetch(FLUX_API_URL, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${hfApiKey}`,
                    'Content-Type': 'application/json',
                    'Accept': 'image/png'
                },
                body: JSON.stringify(requestBody)
            });

            if (!response.ok) {
                const errorData = await response.json().catch(() => ({}));
                throw new Error(errorData.error || `HTTP Error ${response.status}`);
            }

            const blob = await response.blob();
            const objectUrl = URL.createObjectURL(blob);

            imgOutput.className = 'img-output-result';
            imgOutput.innerHTML = '';
            
            const img = document.createElement('img');
            img.className = 'generated-image';
            img.src = objectUrl;
            imgOutput.appendChild(img);

            imgDownload.href = objectUrl;
            imgDownload.download = `flux-${Date.now()}.png`;
            imgActions.classList.remove('hidden');

            showNotification('Image generated! 🎨', 'success');

        } catch (error) {
            imgOutput.className = 'img-output-placeholder';
            imgOutput.innerHTML = `
                <svg style="stroke:#ef4444" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
                <p style="color:#ef4444">Generation failed</p>
            `;
            showNotification(error.message || 'Image generation failed', 'error');
        } finally {
            setImgLoading(false);
        }
    }

    // Notification Wrapper
    function showNotification(message, type) {
        const container = document.getElementById('notification-container');
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.textContent = message;
        
        container.appendChild(toast);
        
        // Trigger reflow
        void toast.offsetWidth;
        
        toast.classList.add('show');
        
        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => {
                toast.remove();
            }, 300); // Wait for transition
        }, 3000);
    }
});
