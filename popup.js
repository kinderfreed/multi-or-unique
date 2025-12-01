const $ = id => document.getElementById(id);
let paused = false;

// Log function
function log(msg, type = '') {
  const div = document.createElement('div');
  div.className = type ? `log-${type}` : '';
  div.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  $('log').prepend(div);
}

// Update status
function setStatus(text, state = '') {
  $('statusText').textContent = text;
  $('dot').className = 'dot' + (state ? ` ${state}` : '');
}

// Load saved data
async function loadData() {
  const data = await chrome.storage.local.get(['sites', 'formData', 'delay']);
  
  $('siteCount').textContent = `${data.sites?.length || 0} sites`;
  
  if (data.formData) {
    if (data.formData.email) $('email').value = data.formData.email;
    if (data.formData.firstName) $('firstName').value = data.formData.firstName;
    if (data.formData.lastName) $('lastName').value = data.formData.lastName;
    if (data.formData.phone) $('phone').value = data.formData.phone;
    if (data.formData.password) $('password').value = data.formData.password;
  }
  
  if (data.delay) $('delay').value = data.delay;
}

// Import sites
$('importBtn').onclick = () => $('fileInput').click();

$('fileInput').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  
  try {
    const text = await file.text();
    const lines = text.split(/[\r\n,]+/).map(s => s.trim()).filter(Boolean);
    
    // Add https:// if missing
    const sites = lines.map(s => s.match(/^https?:\/\//) ? s : `https://${s}`);
    
    // Get existing and merge
    const existing = (await chrome.storage.local.get('sites')).sites || [];
    const merged = [...new Set([...existing, ...sites])];
    
    await chrome.storage.local.set({ sites: merged });
    $('siteCount').textContent = `${merged.length} sites`;
    log(`✅ Imported ${sites.length} sites (Total: ${merged.length})`, 'success');
  } catch (err) {
    log(`❌ Error: ${err.message}`, 'error');
  }
  
  e.target.value = '';
};

// Clear sites
$('clearBtn').onclick = async () => {
  if (!confirm('Clear all sites?')) return;
  await chrome.storage.local.set({ sites: [] });
  $('siteCount').textContent = '0 sites';
  log('🗑️ Sites cleared');
};

// Start
$('startBtn').onclick = async () => {
  const email = $('email').value.trim();
  
  if (!email) {
    log('❌ Please enter an email address', 'error');
    return;
  }
  
  const { sites = [] } = await chrome.storage.local.get('sites');
  
  if (!sites.length) {
    log('❌ Please import sites first', 'error');
    return;
  }
  
  // Save form data
  const formData = {
    email,
    firstName: $('firstName').value.trim(),
    lastName: $('lastName').value.trim(),
    phone: $('phone').value.trim(),
    password: $('password').value.trim() || 'Test123!@#',
    fullName: `${$('firstName').value.trim()} ${$('lastName').value.trim()}`.trim()
  };
  
  const delay = parseInt($('delay').value) || 4000;
  
  await chrome.storage.local.set({ formData, delay });
  
  chrome.runtime.sendMessage({ action: 'start' });
  setStatus('Running', 'running');
  log(`🚀 Starting with ${sites.length} sites...`, 'success');
};

// Pause
$('pauseBtn').onclick = () => {
  paused = !paused;
  
  if (paused) {
    chrome.runtime.sendMessage({ action: 'pause' });
    $('pauseBtn').textContent = '▶';
    setStatus('Paused', 'paused');
  } else {
    chrome.runtime.sendMessage({ action: 'resume' });
    $('pauseBtn').textContent = '⏸';
    setStatus('Running', 'running');
  }
};

// Stop
$('stopBtn').onclick = () => {
  chrome.runtime.sendMessage({ action: 'stop' });
  setStatus('Stopping...');
  paused = false;
  $('pauseBtn').textContent = '⏸';
};

// Clear log
$('clearLogBtn').onclick = () => {
  $('log').innerHTML = '';
};

// Listen to background messages
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'log') {
    const type = msg.text.includes('✅') ? 'success' : 
                 msg.text.includes('❌') ? 'error' : '';
    log(msg.text, type);
  }
  
  if (msg.type === 'status') {
    const state = msg.text === 'Running' ? 'running' : 
                  msg.text === 'Paused' ? 'paused' : '';
    setStatus(msg.text, state);
    
    if (msg.text === 'Idle') {
      paused = false;
      $('pauseBtn').textContent = '⏸';
    }
  }
  
  if (msg.type === 'progress') {
    $('progress').textContent = msg.text;
  }
});

// Initialize
loadData();
log('Ready. Import sites and click START.');