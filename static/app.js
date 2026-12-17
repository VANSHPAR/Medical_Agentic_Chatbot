const $ = (id) => document.getElementById(id);

let history = [];
let imageData = null;
let recorder = null;
let audioChunks = [];
let cameraStream = null;
let lastAnswer = '';
let conversationId = null;

const headers = () => {
  const h = {};
  const token = $('token').value.trim();
  if (token) h.Authorization = `Bearer ${token}`;
  if (conversationId) h['X-Conversation-ID'] = conversationId;
  return h;
};

const TOOL_LABELS = {
  pinecone: 'Knowledge Base',
  tavily: 'Tavily Web',
  vision: 'Vision',
};

function renderSources(container, sources = []) {
  if (!sources.length) return;
  const wrap = document.createElement('div');
  wrap.className = 'sources';

  const label = document.createElement('span');
  label.className = 'sources-label';
  label.textContent = 'Sources:';
  wrap.appendChild(label);

  sources.slice(0, 8).forEach((src) => {
    if (src.type === 'pdf') {
      const pill = document.createElement('span');
      pill.className = 'source-pill';
      pill.textContent = `PDF p.${src.page}`;
      wrap.appendChild(pill);
    } else if (src.url) {
      const link = document.createElement('a');
      link.className = 'source-pill';
      link.href = src.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = src.title || src.url;
      link.title = src.url;
      wrap.appendChild(link);
    }
  });

  container.appendChild(wrap);
}

function renderTools(metaEl, tools = []) {
  tools.forEach((tool) => {
    const badge = document.createElement('span');
    badge.className = 'tool-badge';
    badge.textContent = TOOL_LABELS[tool] || tool;
    metaEl.appendChild(badge);
  });
}

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInline(text) {
  let out = text.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
  return out;
}

function renderMarkdown(md) {
  if (!md) return '';
  const codeBlocks = [];
  let text = escapeHtml(md).replace(/```(?:\w+)?\n([\s\S]*?)```/g, (_, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre><code>${code.replace(/\n$/, '')}</code></pre>`);
    return `\n@@CODEBLOCK_${idx}@@\n`;
  });

  const lines = text.split(/\r?\n/);
  const html = [];
  let listType = null;
  let para = [];

  const flushPara = () => {
    if (!para.length) return;
    html.push(`<p>${para.map(formatInline).join('<br>')}</p>`);
    para = [];
  };
  const closeList = () => {
    if (!listType) return;
    html.push(listType === 'ul' ? '</ul>' : '</ol>');
    listType = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();

    if (!trimmed) {
      flushPara();
      closeList();
      continue;
    }

    const codeMatch = trimmed.match(/^@@CODEBLOCK_(\d+)@@$/);
    if (codeMatch) {
      flushPara();
      closeList();
      html.push(codeBlocks[Number(codeMatch[1])]);
      continue;
    }

    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      flushPara();
      closeList();
      html.push('<hr>');
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      flushPara();
      closeList();
      const level = headingMatch[1].length;
      html.push(`<h${level}>${formatInline(headingMatch[2])}</h${level}>`);
      continue;
    }

    const quoteMatch = trimmed.match(/^&gt;\s?(.*)$/);
    if (quoteMatch) {
      flushPara();
      closeList();
      html.push(`<blockquote>${formatInline(quoteMatch[1])}</blockquote>`);
      continue;
    }

    const ulMatch = trimmed.match(/^[-*+]\s+(.+)$/);
    if (ulMatch) {
      flushPara();
      if (listType !== 'ul') {
        closeList();
        listType = 'ul';
        html.push('<ul>');
      }
      html.push(`<li>${formatInline(ulMatch[1])}</li>`);
      continue;
    }

    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      flushPara();
      if (listType !== 'ol') {
        closeList();
        listType = 'ol';
        html.push('<ol>');
      }
      html.push(`<li>${formatInline(olMatch[1])}</li>`);
      continue;
    }

    closeList();
    para.push(trimmed);
  }

  flushPara();
  closeList();
  return html.join('');
}

function createMessage(text, kind = 'bot', { sources = [], tools = [], isThinking = false, isError = false } = {}) {
  const article = document.createElement('article');
  article.className = `msg ${kind}${isError ? ' error' : ''}`;

  const avatar = document.createElement('div');
  avatar.className = 'msg-avatar';
  avatar.setAttribute('aria-hidden', 'true');
  avatar.textContent = kind === 'user' ? 'You' : 'M';

  const body = document.createElement('div');
  body.className = 'msg-body';

  const meta = document.createElement('div');
  meta.className = 'msg-meta';

  const author = document.createElement('span');
  author.className = 'msg-author';
  author.textContent = kind === 'user' ? 'You' : 'MediAssist AI';
  meta.appendChild(author);

  if (tools.length) renderTools(meta, tools);

  const textEl = document.createElement('div');
  textEl.className = isThinking ? 'msg-text thinking-dots' : 'msg-text';
  textEl.textContent = text;

  body.appendChild(meta);
  body.appendChild(textEl);
  if (sources.length) renderSources(body, sources);

  article.appendChild(avatar);
  article.appendChild(body);
  $('messages').appendChild(article);
  $('messages').scrollTop = $('messages').scrollHeight;

  return { article, body, meta, textEl };
}

async function check() {
  const statusEl = $('status');
  try {
    const r = await fetch('/api/health');
    const d = await r.json();
    if (d.configured) {
      statusEl.textContent = d.tavily ? '● Connected • Web ready' : '● Connected';
      statusEl.className = 'status-pill ok';
    } else {
      statusEl.textContent = '⚠ Configure API keys';
      statusEl.className = 'status-pill warn';
    }
  } catch {
    statusEl.textContent = '● Server offline';
    statusEl.className = 'status-pill warn';
  }
}
check();

function setImage(file) {
  if (!file) return;
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5e6) {
    alert('Please use a PNG, JPEG, or WEBP image under 5 MB.');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    imageData = reader.result;
    $('thumbnail').src = imageData;
    $('preview').hidden = false;
  };
  reader.readAsDataURL(file);
}

$('image').addEventListener('change', (e) => setImage(e.target.files[0]));
$('remove').onclick = () => {
  imageData = null;
  $('preview').hidden = true;
  $('image').value = '';
};

function bindQuickPrompts() {
  document.querySelectorAll('.prompt-chip').forEach((btn) => {
    btn.onclick = () => {
      $('message').value = btn.dataset.prompt || '';
      $('chatForm').requestSubmit();
    };
  });
}
bindQuickPrompts();

$('newChat').onclick = () => {
  history = [];
  lastAnswer = '';
  conversationId = null;
  $('remove').click();
  $('messages').innerHTML = `
    <article class="msg bot welcome-card">
      <div class="msg-avatar" aria-hidden="true">M</div>
      <div class="msg-body">
        <div class="msg-meta"><span class="msg-author">MediAssist AI</span></div>
        <div class="msg-text">Started a new conversation. Ask a medical question, attach an image, or use voice input.</div>
        <div class="quick-prompts">
          <button type="button" class="prompt-chip" data-prompt="What are the latest clinical guidelines for managing asthma?">Latest asthma guidelines</button>
          <button type="button" class="prompt-chip" data-prompt="What are common causes of persistent headaches and when should I see a doctor?">Headache warning signs</button>
          <button type="button" class="prompt-chip" data-prompt="What are the current 2026 recommendations for hypertension management?">2026 hypertension guidance</button>
        </div>
      </div>
    </article>`;
  bindQuickPrompts();
  $('message').focus();
};

$('message').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    $('chatForm').requestSubmit();
  }
});

$('chatForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const message = $('message').value.trim();
  if (!message) return;

  const prior = history.slice(-8);
  createMessage(message, 'user');
  $('message').value = '';
  $('send').disabled = true;

  const pending = createMessage('Reviewing clinical sources…', 'bot', { isThinking: true });

  try {
    const r = await fetch('/api/chat', {
      method: 'POST',
      headers: { ...headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, history: prior, image_data: imageData }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || 'Request failed');

    if (d.conversation_id) conversationId = d.conversation_id;

    pending.textEl.className = 'msg-text md-preview';
    pending.textEl.innerHTML = renderMarkdown(d.answer);
    lastAnswer = d.answer;

    if (d.tools?.length) renderTools(pending.meta, d.tools);
    if (d.sources?.length) renderSources(pending.body, d.sources);

    history.push({ role: 'user', content: message }, { role: 'assistant', content: d.answer });
    $('remove').click();
  } catch (err) {
    pending.article.classList.add('error');
    pending.textEl.className = 'msg-text';
    pending.textEl.textContent = `Error: ${err.message}`;
  } finally {
    $('send').disabled = false;
    $('messages').scrollTop = $('messages').scrollHeight;
  }
});

$('mic').onclick = async () => {
  if (recorder && recorder.state === 'recording') {
    recorder.stop();
    $('mic').classList.remove('recording');
    $('mic').querySelector('span').textContent = 'Voice';
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = [];
    recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (e) => audioChunks.push(e.data);
    recorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(audioChunks, { type: recorder.mimeType });
      const data = new FormData();
      data.append('file', blob, 'voice.webm');
      $('mic').disabled = true;
      try {
        const r = await fetch('/api/transcribe', { method: 'POST', headers: headers(), body: data });
        const out = await r.json();
        if (!r.ok) throw Error(out.detail || 'Speech transcription unavailable');
        $('message').value = out.text;
        $('message').focus();
      } catch (e) {
        alert(e.message);
      } finally {
        $('mic').disabled = false;
      }
    };
    recorder.start();
    $('mic').classList.add('recording');
    $('mic').querySelector('span').textContent = 'Stop';
  } catch (e) {
    alert('Microphone unavailable: ' + e.message);
  }
};

$('listen').onclick = async () => {
  if (!lastAnswer) return alert('Ask a question first.');
  $('listen').disabled = true;
  try {
    const r = await fetch('/api/speak', {
      method: 'POST',
      headers: { ...headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: lastAnswer }),
    });
    if (!r.ok) {
      const err = await r.json().catch(() => ({}));
      throw Error(err.detail || 'Speech unavailable');
    }
    const url = URL.createObjectURL(await r.blob());
    const audio = new Audio(url);
    audio.onended = () => URL.revokeObjectURL(url);
    await audio.play();
  } catch (e) {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(lastAnswer));
    } else {
      alert(e.message);
    }
  } finally {
    $('listen').disabled = false;
  }
};

$('camera').onclick = async () => {
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    $('video').srcObject = cameraStream;
    $('cameraPanel').hidden = false;
    $('cameraActions').hidden = false;
  } catch (e) {
    alert('Camera unavailable: ' + e.message);
  }
};

$('closeCamera').onclick = () => {
  cameraStream?.getTracks().forEach((t) => t.stop());
  cameraStream = null;
  $('cameraPanel').hidden = true;
  $('cameraActions').hidden = true;
};

$('snap').onclick = () => {
  const v = $('video');
  const c = $('canvas');
  c.width = v.videoWidth;
  c.height = v.videoHeight;
  c.getContext('2d').drawImage(v, 0, 0);
  c.toBlob(
    (b) => setImage(new File([b], 'camera.jpg', { type: 'image/jpeg' })),
    'image/jpeg',
    0.85
  );
  $('closeCamera').click();
};
