(() => {
  const $ = (s) => document.querySelector(s);
  const home = $('#home'), chat = $('#chat'), log = $('#log'), input = $('#input'),
        sendBtn = $('#send'), nextBtn = $('#next'), statusEl = $('#status'), fileIn = $('#file');

  let ws, state = 'idle', typingEl = null, typingTimer = null, sentTyping = false, confirmTimer = null, retry = 0;

  // ---------- connection (auto-reconnect) ----------
  function connect() {
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
    ws.onopen = () => { retry = 0; if (!chat.classList.contains('hidden')) find(); };
    ws.onmessage = (e) => handle(JSON.parse(e.data));
    ws.onclose = () => {
      if (state === 'chatting' || state === 'searching') sys('Connection lost. Reconnecting…', 'warn');
      setState('idle');
      setTimeout(connect, Math.min(5000, 500 * 2 ** retry++));
    };
  }
  const send = (o) => ws && ws.readyState === 1 && ws.send(JSON.stringify(o));

  function handle(m) {
    switch (m.t) {
      case 'online': document.querySelectorAll('.online-n').forEach((el) => (el.textContent = m.n.toLocaleString())); break;
      case 'searching':
        setState('searching');
        log.innerHTML = '<div class="spinner"></div><div class="sys">Looking for someone to chat with…</div>';
        break;
      case 'matched':
        setState('chatting');
        log.innerHTML = '';
        sys("You're now chatting with a random stranger. Say hi! 👋");
        input.focus();
        break;
      case 'msg': hideTyping(); bubble(m.text, 'them'); notify(); break;
      case 'img': hideTyping(); image(m.data, 'them'); notify(); break;
      case 'typing': m.on ? showTyping() : hideTyping(); break;
      case 'left':
        hideTyping();
        setState('ended');
        sys('Stranger has left the chat.');
        endActions();
        break;
      case 'slow': sys("You're sending messages too fast.", 'warn'); break;
      case 'idle': setState('idle'); break;
    }
  }

  // ---------- UI state ----------
  function setState(s) {
    state = s;
    const on = s === 'chatting';
    input.disabled = !on; sendBtn.disabled = !on || !input.value.trim();
    statusEl.textContent = { idle: 'Offline', searching: 'Searching…', chatting: 'Online', ended: 'Left the chat' }[s];
    statusEl.classList.toggle('on', on);
    resetNext();
  }
  function find() { hideTyping(); send({ t: 'find' }); }

  function resetNext() { clearTimeout(confirmTimer); nextBtn.classList.remove('confirm'); nextBtn.textContent = state === 'searching' ? 'Stop' : 'Next'; }

  nextBtn.onclick = () => {
    if (state === 'searching') { send({ t: 'stop' }); setState('ended'); log.innerHTML = ''; sys('Search stopped.'); endActions(); return; }
    // Ask once for confirmation while chatting so nobody skips by accident.
    if (state === 'chatting' && !nextBtn.classList.contains('confirm')) {
      nextBtn.classList.add('confirm'); nextBtn.textContent = 'Sure?';
      confirmTimer = setTimeout(resetNext, 3000);
      return;
    }
    find();
  };

  $('#start').onclick = () => { home.classList.add('hidden'); chat.classList.remove('hidden'); find(); };
  $('#back').onclick = () => { send({ t: 'stop' }); setState('idle'); log.innerHTML = ''; chat.classList.add('hidden'); home.classList.remove('hidden'); };

  // ---------- messages ----------
  const atBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  function add(el) { const stick = atBottom(); (typingEl && typingEl.parentNode ? log.insertBefore(el, typingEl) : log.appendChild(el)); if (stick || el.classList.contains('me')) log.scrollTop = log.scrollHeight; }
  function bubble(text, who) { const d = document.createElement('div'); d.className = 'msg ' + who; d.textContent = text; add(d); }
  function image(src, who) {
    const d = document.createElement('div'); d.className = 'msg img ' + who;
    const img = new Image(); img.src = src; img.onload = () => { if (atBottom() || who === 'me') log.scrollTop = log.scrollHeight; };
    img.onclick = () => { const v = document.createElement('div'); v.className = 'viewer'; v.appendChild(img.cloneNode()); v.onclick = () => v.remove(); document.body.appendChild(v); };
    d.appendChild(img); add(d);
  }
  function sys(text, cls = '') { const d = document.createElement('div'); d.className = 'sys ' + cls; d.textContent = text; add(d); }
  function endActions() {
    const d = document.createElement('div'); d.className = 'sys';
    const b = document.createElement('button'); b.className = 'btn-primary'; b.style.cssText = 'width:auto;padding:10px 22px;font-size:15px;margin-top:6px';
    b.textContent = 'Find a new stranger'; b.onclick = find; d.appendChild(b); add(d);
  }
  function showTyping() {
    if (typingEl) return;
    typingEl = document.createElement('div'); typingEl.className = 'typing'; typingEl.innerHTML = '<i></i><i></i><i></i>';
    const stick = atBottom(); log.appendChild(typingEl); if (stick) log.scrollTop = log.scrollHeight;
  }
  function hideTyping() { if (typingEl) { typingEl.remove(); typingEl = null; } }

  function sendMsg() {
    const text = input.value.trim();
    if (!text || state !== 'chatting') return;
    send({ t: 'msg', text }); bubble(text, 'me');
    input.value = ''; autosize(); sendBtn.disabled = true; stopTyping();
    input.focus();
  }
  sendBtn.onclick = sendMsg;
  input.addEventListener('keydown', (e) => {
    // Enter sends on desktop; on phones the keyboard's send key does too.
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMsg(); }
    if (e.key === 'Escape') nextBtn.click();
  });
  input.addEventListener('input', () => {
    autosize(); sendBtn.disabled = !input.value.trim() || state !== 'chatting';
    if (!sentTyping && input.value) { sentTyping = true; send({ t: 'typing', on: true }); }
    clearTimeout(typingTimer); typingTimer = setTimeout(stopTyping, 2500);
    if (!input.value) stopTyping();
  });
  function stopTyping() { clearTimeout(typingTimer); if (sentTyping) { sentTyping = false; send({ t: 'typing', on: false }); } }
  function autosize() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 120) + 'px'; }

  // ---------- photos (compressed in the browser before sending) ----------
  fileIn.onchange = async () => {
    const f = fileIn.files[0]; fileIn.value = '';
    if (!f || state !== 'chatting') return;
    try {
      const bmp = await createImageBitmap(f);
      const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      let q = 0.8, data = c.toDataURL('image/jpeg', q);
      while (data.length > 650000 && q > 0.3) { q -= 0.15; data = c.toDataURL('image/jpeg', q); }
      send({ t: 'img', data }); image(data, 'me');
    } catch { sys('Could not send that image.', 'warn'); }
  };

  // ---------- tab title alert when a message arrives in the background ----------
  let unread = 0; const baseTitle = document.title;
  function notify() { if (document.hidden) { unread++; document.title = `(${unread}) New message`; } }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { unread = 0; document.title = baseTitle; } });

  connect();
})();
