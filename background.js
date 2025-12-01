let running = false, paused = false, stop = false;

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (msg.action === 'start' && !running) startProcess();
  if (msg.action === 'stop') stop = true;
  if (msg.action === 'pause') { paused = true; sendMsg('status', 'Paused'); }
  if (msg.action === 'resume') { paused = false; sendMsg('status', 'Running'); }
  if (msg.action === 'result') handleResult(msg, sender.tab);
});

function sendMsg(type, text) {
  chrome.runtime.sendMessage({ type, text }).catch(() => {});
}

function log(text) {
  chrome.runtime.sendMessage({ type: 'log', text }).catch(() => {});
}

async function startProcess() {
  running = true; stop = false; paused = false;
  
  const data = await chrome.storage.local.get(['sites', 'formData', 'delay']);
  const sites = data.sites || [];
  const formData = data.formData || {};
  const delay = data.delay || 4000;

  if (!sites.length) {
    log('❌ No sites imported');
    running = false;
    return;
  }

  log(`🚀 Starting: ${sites.length} sites`);
  sendMsg('status', 'Running');

  for (let i = 0; i < sites.length; i++) {
    if (stop) break;
    while (paused && !stop) await sleep(500);
    if (stop) break;

    const site = sites[i];
    log(`📍 [${i + 1}/${sites.length}] ${site}`);
    sendMsg('progress', `${i + 1} / ${sites.length}`);

    try {
      const tab = await chrome.tabs.create({ url: site, active: false });
      
      // Wait for page to load
      await sleep(3000);
      
      // Inject and run the content script
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: runOnPage,
        args: [formData]
      });

      // Wait for result
      const result = await waitForResult(tab.id, 25000);
      log(`${result.success ? '✅' : '❌'} ${site}: ${result.message}`);

      // Close tab
      await sleep(2000);
      try { await chrome.tabs.remove(tab.id); } catch (e) {}

    } catch (err) {
      log(`❌ ${site}: ${err.message}`);
    }

    // Delay
    if (i < sites.length - 1 && !stop) {
      await sleep(delay);
    }
  }

  log('🏁 Finished!');
  sendMsg('status', 'Idle');
  running = false;
}

function runOnPage(formData) {
  // This function runs inside the page
  (async function() {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    
    // Show notification on page
    function notify(msg) {
      let el = document.getElementById('auto-sub-notify');
      if (!el) {
        el = document.createElement('div');
        el.id = 'auto-sub-notify';
        el.style.cssText = 'position:fixed;bottom:20px;right:20px;background:#1a1a2e;color:#fff;padding:16px 20px;border-radius:12px;z-index:999999;font:14px system-ui;box-shadow:0 10px 40px rgba(0,0,0,0.5);border:1px solid #4a90d9;max-width:300px;';
        document.body.appendChild(el);
      }
      el.textContent = msg;
      el.style.display = 'block';
    }

    function sendResult(success, message) {
      chrome.runtime.sendMessage({ action: 'result', success, message });
    }

    notify('🔍 Scrolling page...');

    // Step 1: Scroll to bottom slowly to load all content
    async function scrollPage() {
      const scrollStep = 300;
      const scrollDelay = 100;
      let lastHeight = 0;
      
      while (true) {
        window.scrollBy(0, scrollStep);
        await sleep(scrollDelay);
        
        const currentHeight = window.scrollY;
        if (currentHeight === lastHeight) break;
        if (currentHeight > 10000) break; // Max scroll
        lastHeight = currentHeight;
      }
      
      // Scroll back up a bit and down to footer
      window.scrollTo(0, document.body.scrollHeight - window.innerHeight);
      await sleep(500);
    }

    await scrollPage();
    notify('🔍 Looking for subscription form...');
    await sleep(1000);

    // Step 2: Find email input
    function findEmailInput() {
      // Try type="email" first
      let inputs = document.querySelectorAll('input[type="email"]');
      if (inputs.length) return inputs[inputs.length - 1]; // Last one (usually footer)

      // Try by name/id/placeholder
      const keywords = ['email', 'mail', 'newsletter', 'subscribe', 'courriel'];
      inputs = document.querySelectorAll('input[type="text"], input:not([type])');
      
      for (let inp of inputs) {
        const attrs = (inp.name + inp.id + inp.placeholder + inp.className).toLowerCase();
        if (keywords.some(k => attrs.includes(k))) return inp;
      }
      
      return null;
    }

    // Step 3: Find submit button near email input
    function findSubmitButton(emailInput) {
      const container = emailInput.closest('form') || emailInput.closest('div') || emailInput.parentElement;
      
      // Keywords for submit buttons
      const keywords = ['submit', 'subscribe', 'sign', 'join', 'send', 'go', 'ok', 
                       'inscrire', 'abonner', 'envoyer', 'valider', 'inscription'];
      
      // Find buttons
      const buttons = container.querySelectorAll('button, input[type="submit"], input[type="button"], a');
      
      for (let btn of buttons) {
        const text = (btn.innerText || btn.value || btn.className || '').toLowerCase();
        if (keywords.some(k => text.includes(k))) return btn;
      }
      
      // Return first button if no keyword match
      if (buttons.length) return buttons[0];
      
      // Check parent containers
      let parent = container.parentElement;
      for (let i = 0; i < 3 && parent; i++) {
        const btns = parent.querySelectorAll('button, input[type="submit"]');
        if (btns.length) return btns[0];
        parent = parent.parentElement;
      }
      
      return null;
    }

    // Step 4: Fill other fields
    function fillOtherFields(container, data) {
      const inputs = container.querySelectorAll('input, select');
      
      for (let inp of inputs) {
        if (inp.type === 'email' || inp.type === 'hidden' || inp.type === 'submit') continue;
        
        const attrs = (inp.name + inp.id + inp.placeholder + (inp.className || '')).toLowerCase();
        let value = null;

        if (attrs.match(/first|prenom|fname|prénom/)) value = data.firstName;
        else if (attrs.match(/last|surname|family|lname|nom/)) value = data.lastName;
        else if (attrs.match(/name|nom/) && !attrs.match(/first|last|user/)) value = data.fullName || `${data.firstName || ''} ${data.lastName || ''}`.trim();
        else if (attrs.match(/phone|tel|mobile/)) value = data.phone;
        else if (inp.type === 'password') value = data.password || 'Test123!@#';

        if (value && inp.tagName === 'SELECT') {
          // Handle select
          const opts = Array.from(inp.options);
          const match = opts.find(o => o.text.toLowerCase().includes(value.toLowerCase()));
          if (match) inp.value = match.value;
        } else if (value) {
          inp.focus();
          inp.value = value;
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          inp.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
    }

    // Execute
    const emailInput = findEmailInput();
    
    if (!emailInput) {
      notify('❌ No email field found');
      sendResult(false, 'No email field found');
      return;
    }

    // Scroll to email input
    emailInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
    await sleep(500);

    notify('📝 Filling form...');

    // Fill email
    const email = formData.email || 'test@example.com';
    emailInput.focus();
    emailInput.value = email;
    emailInput.dispatchEvent(new Event('input', { bubbles: true }));
    emailInput.dispatchEvent(new Event('change', { bubbles: true }));
    emailInput.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));

    // Fill other fields
    const container = emailInput.closest('form') || emailInput.closest('div') || emailInput.parentElement;
    fillOtherFields(container, formData);

    await sleep(500);

    // Find and click submit
    const submitBtn = findSubmitButton(emailInput);
    
    if (submitBtn) {
      notify('🚀 Submitting...');
      await sleep(300);
      
      submitBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
      await sleep(300);
      
      // Try multiple click methods
      try {
        submitBtn.click();
      } catch (e) {}
      
      try {
        submitBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      } catch (e) {}

      // Also try form submit
      const form = emailInput.closest('form');
      if (form) {
        try { form.submit(); } catch (e) {}
      }

      await sleep(1500);
      notify('✅ Done!');
      sendResult(true, `Submitted with ${email}`);
    } else {
      notify('⚠️ Filled but no submit button found');
      sendResult(true, 'Filled but no submit button');
    }
  })();
}

function waitForResult(tabId, timeout) {
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      chrome.runtime.onMessage.removeListener(listener);
      resolve({ success: false, message: 'Timeout' });
    }, timeout);

    function listener(msg, sender) {
      if (sender.tab?.id === tabId && msg.action === 'result') {
        clearTimeout(timer);
        chrome.runtime.onMessage.removeListener(listener);
        resolve({ success: msg.success, message: msg.message });
      }
    }
    chrome.runtime.onMessage.addListener(listener);
  });
}

function handleResult(msg, tab) {
  // Result handled in waitForResult
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}