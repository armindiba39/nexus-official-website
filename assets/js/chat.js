const form = document.getElementById('chatForm');
const input = document.getElementById('messageInput');
const messagesEl = document.getElementById('messages');
const welcome = document.getElementById('welcome');
const chatArea = document.getElementById('chatArea');
const sidebar = document.getElementById('sidebar');
const sendButton = document.getElementById('sendButton');
const newChatButton = document.getElementById('newChat');
const statusEl = document.getElementById('engineStatus');

const MODEL_ID = 'onnx-community/Qwen2.5-0.5B-Instruct';
const TRANSFORMERS_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0';
const STORAGE_KEY = 'nexus.sofia.webchat.v1';
const SYSTEM_PROMPT = 'تو SOFIA، دستیار هوشمند NEXUS هستی. به زبان کاربر، طبیعی، دقیق و مفید پاسخ بده. اگر مطمئن نیستی، صادقانه بگو. ادعای آگاهی یا احساس انسانی نکن.';
let transformersPromise = null;
let generator = null;
let loadingPromise = null;
let busy = false;
const DOWNLOAD_APPROVAL_KEY = 'nexus.sofia.model-download-approved.v1';
let downloadApproved = (() => {
  try { return localStorage.getItem(DOWNLOAD_APPROVAL_KEY) === 'yes'; }
  catch { return false; }
})();
const history = [{ role: 'system', content: SYSTEM_PROMPT }];

function setStatus(message) {
  statusEl.textContent = message;
}

function scrollToBottom() {
  chatArea.scrollTop = chatArea.scrollHeight;
}

function saveHistory() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(history.slice(1).slice(-30)));
  } catch (error) {
    console.warn('SOFIA could not save local chat history.', error);
    setStatus('ذخیرهٔ محلی گفتگو در این مرورگر در دسترس نیست؛ گفتگو تا زمان بستن صفحه باقی می‌ماند.');
  }
}

function addMessage(role, text = '') {
  const row = document.createElement('div');
  row.className = 'message ' + role;
  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = role === 'user' ? 'ش' : 'S';
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = text;
  row.append(avatar, bubble);
  messagesEl.append(row);
  scrollToBottom();
  return bubble;
}

function restoreHistory() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    if (!Array.isArray(saved)) return;
    const valid = saved.filter(item =>
      item && (item.role === 'user' || item.role === 'assistant') &&
      typeof item.content === 'string'
    ).slice(-30);
    if (!valid.length) return;
    history.push(...valid);
    welcome.hidden = true;
    for (const item of valid) addMessage(item.role, item.content);
    setStatus('گفتگوی قبلی از حافظهٔ همین مرورگر بازیابی شد · مدل هنگام ارسال پیام آماده می‌شود');
  } catch (error) {
    console.warn('SOFIA could not restore local chat history.', error);
  }
}

function setBusy(value) {
  busy = value;
  sendButton.disabled = value;
  input.disabled = value;
  newChatButton.disabled = value;
  sendButton.textContent = value ? '…' : '↑';
}

async function getTransformers() {
  if (!transformersPromise) {
    transformersPromise = import(TRANSFORMERS_URL).then(async module => {
      // Keep completed model files in the browser Cache API across page visits.
      // Request persistent storage where the browser supports it (notably useful
      // on mobile browsers that may otherwise evict site data under pressure).
      module.env.useBrowserCache = true;
      module.env.cacheKey = 'transformers-cache';
      if (navigator.storage?.persist) {
        try {
          const persisted = await navigator.storage.persist();
          if (!persisted) {
            console.info('Persistent browser storage was not granted; completed model files may still use the browser cache.');
          }
        } catch (error) {
          console.info('Could not request persistent browser storage.', error);
        }
      }
      return module;
    }).catch(error => {
      transformersPromise = null;
      throw error;
    });
  }
  return transformersPromise;
}

function modelProgress(progress) {
  if (progress.status === 'progress' && Number.isFinite(progress.progress)) {
    setStatus('دریافت مدل روی دستگاه شما: ' + Math.round(progress.progress) + '٪');
  } else if (progress.status === 'initiate') {
    setStatus('در حال دریافت فایل مدل: ' + (progress.file || ''));
  }
}

async function createGenerator(device) {
  const { pipeline } = await getTransformers();
  return pipeline('text-generation', MODEL_ID, {
    device,
    dtype: 'q4',
    progress_callback: modelProgress
  });
}

async function loadModel() {
  if (generator) return generator;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    if (navigator.gpu) {
      setStatus('در حال بررسی WebGPU و آماده‌سازی مدل روی GPU…');
      try {
        generator = await createGenerator('webgpu');
        setStatus('مدل محلی آماده است · GPU');
        return generator;
      } catch (gpuError) {
        console.warn('WebGPU unavailable; falling back to WASM/CPU.', gpuError);
        setStatus('اجرای GPU ممکن نشد؛ در حال تلاش با پردازنده…');
      }
    } else {
      setStatus('WebGPU در دسترس نیست؛ مدل با پردازنده اجرا می‌شود. در حال آماده‌سازی…');
    }

    try {
      generator = await createGenerator('wasm');
      setStatus('مدل محلی آماده است · CPU');
      return generator;
    } catch (cpuError) {
      const reason = cpuError?.message || String(cpuError);
      throw new Error('مدل در این مرورگر بارگذاری نشد. اتصال اینترنت، فضای خالی دستگاه و پشتیبانی مرورگر را بررسی کن. جزئیات: ' + reason);
    }
  })();

  try {
    return await loadingPromise;
  } catch (error) {
    generator = null;
    loadingPromise = null;
    throw error;
  }
}

async function sendMessage() {
  const value = input.value.trim();
  if (!value || busy) return;

  if (!downloadApproved && !generator) {
    const accepted = window.confirm('برای اجرای SOFIA باید مدل Qwen2.5 از Hugging Face دانلود شود و در حافظهٔ مرورگر ذخیره گردد. حجم دانلود به فایل‌های مدل بستگی دارد. پردازش پیام‌ها روی دستگاه خودت انجام می‌شود و متن گفتگو به سرور NEXUS ارسال نمی‌شود. ادامه می‌دهی؟');
    if (!accepted) return;
    downloadApproved = true;
    try { localStorage.setItem(DOWNLOAD_APPROVAL_KEY, 'yes'); }
    catch (error) { console.info('Could not persist model download approval.', error); }
  }

  welcome.hidden = true;
  addMessage('user', value);
  input.value = '';
  input.style.height = 'auto';
  const replyBubble = addMessage('assistant', '');
  setBusy(true);
  let userAddedToHistory = false;

  try {
    // Persist the user's message before model loading so a browser reload,
    // tab eviction, or model initialization error cannot erase the conversation.
    history.push({ role: 'user', content: value });
    userAddedToHistory = true;
    saveHistory();

    const model = await loadModel();
    const context = [history[0], ...history.slice(-8)];
    let rendered = '';
    const { TextStreamer } = await getTransformers();
    const streamer = new TextStreamer(model.tokenizer, {
      skip_prompt: true,
      skip_special_tokens: true,
      callback_function: token => {
        rendered += token;
        replyBubble.textContent = rendered;
        scrollToBottom();
      }
    });

    setStatus('SOFIA در حال پاسخ‌گویی روی دستگاه شماست…');
    await model(context, {
      max_new_tokens: 256,
      do_sample: true,
      temperature: 0.7,
      top_p: 0.9,
      streamer
    });

    const clean = rendered.trim();
    const answer = clean || 'پاسخی تولید نشد؛ دوباره امتحان کن.';
    replyBubble.textContent = answer;
    history.push({ role: 'assistant', content: answer });
    saveHistory();
    setStatus('مدل محلی آماده است · گفتگو روی دستگاه انجام می‌شود');
  } catch (error) {
    console.error(error);
    const errorText = 'اجرای مدل با خطا روبه‌رو شد: ' + (error?.message || String(error)) +
      '\n\nاتصال اینترنت، فضای خالی دستگاه و به‌روز بودن مرورگر را بررسی کن و دوباره تلاش کن.';
    replyBubble.textContent = errorText;
    if (userAddedToHistory) {
      history.push({ role: 'assistant', content: errorText });
      saveHistory();
    }
    setStatus('خطا در بارگذاری یا اجرای مدل · پیام و گفتگو ذخیره شدند');
  } finally {
    setBusy(false);
    input.focus();
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  sendMessage();
});

input.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
});

input.addEventListener('input', () => {
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 150) + 'px';
});

document.querySelectorAll('.suggestion').forEach(button => {
  button.addEventListener('click', () => {
    input.value = button.textContent.trim();
    input.focus();
  });
});

newChatButton.addEventListener('click', () => {
  if (busy) return;
  messagesEl.replaceChildren();
  history.splice(1);
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (error) {
    console.warn('SOFIA could not clear local chat history.', error);
  }
  welcome.hidden = false;
  input.value = '';
  input.style.height = 'auto';
  sidebar.classList.remove('open');
  setStatus(generator ? 'مدل محلی آماده است · گفتگوی جدید' : 'مدل هنوز بارگذاری نشده است');
});

document.getElementById('menuButton').addEventListener('click', () => {
  sidebar.classList.toggle('open');
});

document.addEventListener('click', event => {
  if (window.innerWidth <= 760 && sidebar.classList.contains('open') &&
      !sidebar.contains(event.target) && !event.target.closest('#menuButton')) {
    sidebar.classList.remove('open');
  }
});

restoreHistory();
