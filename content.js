// Minimal content script - main logic is injected from background.js
// This just confirms the page is ready

chrome.runtime.sendMessage({ type: 'pageReady' }).catch(() => {});(function() {
  // Keywords for field detection (multi-language)
  const KEYWORDS = {
    email: ['email','e-mail','mail','courriel','correo','البريد'],
    firstName: ['first','firstname','fname','prenom','prénom','given','vorname','nombre'],
    lastName: ['last','lastname','lname','surname','family','nom','nachname','apellido'],
    fullName: ['name','fullname','full_name','nom complet','nombre completo'],
    phone: ['phone','tel','mobile','cellular','téléphone','telefono','telefon','هاتف'],
    password: ['password','passwd','pwd','mot de passe','contraseña','passwort','كلمة'],
    confirmPassword: ['confirm','verification','verify','repeat','retype','confirmer','bestätigen'],
    dob: ['birth','dob','birthday','naissance','nacimiento','geburt','تاريخ الميلاد'],
    gender: ['gender','sex','civility','civilité','titre','title','salutation','anrede','género'],
    address: ['address','adresse','street','rue','calle','straße','عنوان'],
    city: ['city','ville','ciudad','stadt','مدينة'],
    zip: ['zip','postal','postcode','code postal','plz'],
    country: ['country','pays','país','land','بلد'],
    company: ['company','société','empresa','firma','entreprise','organization'],
    submit: ['submit','sign','join','send','register','subscribe','inscription','inscrire','envoyer','valider','s\'abonner','abonnement','rejoindre','enregistrer','créer','create','continuer','continue','next','suivant','ok','go','entrer','enter']
  };

  const CAPTCHA = ['captcha','recaptcha','hcaptcha','turnstile','challenge'];

  // Notify background we're ready
  chrome.runtime.sendMessage({ type: 'ready' });

  window.addEventListener('message', async e => {
    if (e.data?.type === 'FILL_FORM') await fillForm(e.data.payload);
  });

  async function fillForm({ email, autoSubmit, formData, options }) {
    try {
      await sleep(2000); // Wait for page load

      if (hasCaptcha()) {
        notify('⚠️ CAPTCHA detected - skipping', 3000);
        return send('captcha', 'CAPTCHA detected');
      }

      // Find best form
      const form = findBestForm();
      if (!form) {
        notify('❌ No signup form found', 3000);
        return send('not_found', 'No form detected');
      }

      notify(`📝 Form found! Filling...`, 2000);
      
      // Fill all detected fields
      const filled = fillFields(form, email, formData);
      
      if (!filled.email) {
        notify('❌ Could not fill email', 3000);
        return send('not_found', 'Email field not found');
      }

      await sleep(500);
      notify(`✅ Filled ${filled.count} fields`, 2000);

      // Auto-submit if enabled
      if (autoSubmit) {
        await sleep(800);
        const submitted = submitForm(form);
        
        if (submitted) {
          notify('🚀 Form submitted!', 3000);
          return send('success', `Filled ${filled.count} fields and submitted`);
        } else {
          notify('⚠️ Could not auto-submit', 3000);
          return send('success', `Filled ${filled.count} fields (manual submit needed)`);
        }
      }

      return send('success', `Filled ${filled.count} fields`);
    } catch (err) {
      notify(`❌ Error: ${err.message}`, 3000);
      return send('error', err.message);
    }
  }

  function findBestForm() {
    // Strategy 1: Forms with email input
    for (let form of document.querySelectorAll('form')) {
      if (findField(form, 'email')) {
        return { container: form, type: 'form' };
      }
    }

    // Strategy 2: Newsletter sections (footer, sidebars)
    const selectors = [
      'footer', '[class*="footer"]', '[id*="footer"]',
      '[class*="newsletter"]', '[id*="newsletter"]',
      '[class*="subscribe"]', '[id*="subscribe"]',
      '[class*="signup"]', '[id*="signup"]',
      '[class*="register"]', '[id*="register"]'
    ];
    
    for (let sel of selectors) {
      for (let el of document.querySelectorAll(sel)) {
        if (findField(el, 'email')) {
          return { container: el, type: 'section' };
        }
      }
    }

    // Strategy 3: Any container with email + button
    for (let input of document.querySelectorAll('input[type="email"], input[name*="email"], input[id*="email"]')) {
      const container = input.closest('form, section, div, article') || input.parentElement;
      if (container.querySelector('button, [type="submit"], [role="button"]')) {
        return { container, type: 'widget' };
      }
    }

    // Strategy 4: Page body scan
    const emailInput = findField(document.body, 'email');
    if (emailInput) {
      return { container: emailInput.closest('form, div, section') || document.body, type: 'page' };
    }

    return null;
  }

  function findField(container, type) {
    const inputs = container.querySelectorAll('input, select, textarea');
    
    for (let input of inputs) {
      const attrs = getAttrs(input);
      
      // Special handling for email
      if (type === 'email' && input.type === 'email') return input;
      
      // Check keywords
      if (KEYWORDS[type]?.some(kw => attrs.includes(kw))) {
        // For password fields, check type
        if (type === 'password' && input.type !== 'password') continue;
        if (type === 'confirmPassword' && input.type !== 'password') continue;
        return input;
      }
    }
    return null;
  }

  function getAttrs(el) {
    return [el.name, el.id, el.placeholder, el.className, el.getAttribute('aria-label'), el.getAttribute('autocomplete')]
      .filter(Boolean).join(' ').toLowerCase();
  }

  function fillFields(form, email, data) {
    let count = 0, emailFilled = false;
    const { firstName, lastName, fullName, phone, password, dob, gender, address, city, zip, country, company } = data || {};
    
    // Generate password if not provided
    const pwd = password || generatePassword();
    
    // Field mapping
    const fieldMap = [
      ['email', email],
      ['firstName', firstName],
      ['lastName', lastName],
      ['fullName', fullName || (firstName && lastName ? `${firstName} ${lastName}` : '')],
      ['phone', phone],
      ['password', pwd],
      ['confirmPassword', pwd],
      ['dob', dob],
      ['address', address],
      ['city', city],
      ['zip', zip],
      ['country', country],
      ['company', company]
    ];

    // Fill each field type
    for (let [type, value] of fieldMap) {
      if (!value) continue;
      
      const field = findField(form.container, type);
      if (field) {
        if (type === 'email') emailFilled = true;
        
        if (field.tagName === 'SELECT') {
          fillSelect(field, value);
        } else {
          fillInput(field, value);
        }
        count++;
      }
    }

    // Handle gender (radio/select)
    if (gender) {
      const genderField = findField(form.container, 'gender');
      if (genderField) {
        if (genderField.type === 'radio') {
          fillRadio(genderField.name, gender);
        } else if (genderField.tagName === 'SELECT') {
          fillSelect(genderField, gender);
        }
        count++;
      }
    }

    return { email: emailFilled, count };
  }

  function fillInput(el, value) {
    el.focus();
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
    el.blur();
  }

  function fillSelect(el, value) {
    const val = value.toLowerCase();
    const opt = Array.from(el.options).find(o => 
      o.text.toLowerCase().includes(val) || o.value.toLowerCase().includes(val)
    );
    if (opt) {
      el.value = opt.value;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  function fillRadio(name, value) {
    const radios = document.querySelectorAll(`input[type="radio"][name="${name}"]`);
    const val = value.toLowerCase();
    for (let r of radios) {
      if (getAttrs(r).includes(val)) {
        r.checked = true;
        r.dispatchEvent(new Event('change', { bubbles: true }));
        return;
      }
    }
  }

  function submitForm(form) {
    // Find submit button
    const btns = form.container.querySelectorAll('button, [type="submit"], input[type="button"], [role="button"], a.btn, a.button');
    
    for (let btn of btns) {
      const text = (btn.innerText || btn.value || btn.className || '').toLowerCase();
      if (KEYWORDS.submit.some(kw => text.includes(kw))) {
        btn.click();
        return true;
      }
    }

    // Click first button
    if (btns.length) {
      btns[0].click();
      return true;
    }

    // Try form.submit()
    const formEl = form.container.tagName === 'FORM' ? form.container : form.container.querySelector('form');
    if (formEl) {
      try { formEl.submit(); return true; } catch(e) {}
    }

    return false;
  }

  function hasCaptcha() {
    const html = document.documentElement.innerHTML.toLowerCase();
    return CAPTCHA.some(c => html.includes(c));
  }

  function generatePassword() {
    const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%&*';
    let pwd = 'Aa1!'; // Ensure requirements
    for (let i = 4; i < 16; i++) pwd += chars[Math.floor(Math.random() * chars.length)];
    return pwd.split('').sort(() => Math.random() - 0.5).join('');
  }

  function send(type, note) {
    chrome.runtime.sendMessage({ type, note });
  }

  function notify(text, duration = 3000) {
    let el = document.getElementById('vms1-notify');
    if (!el) {
      el = document.createElement('div');
      el.id = 'vms1-notify';
      el.style.cssText = 'position:fixed;bottom:20px;right:20px;background:#0a1628;color:#fff;padding:14px 18px;border-radius:10px;font:14px system-ui;z-index:2147483647;box-shadow:0 8px 24px rgba(0,0,0,0.4);border:1px solid rgba(47,176,255,0.3);';
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.style.display = 'block';
    setTimeout(() => el.style.display = 'none', duration);
  }

  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
})();