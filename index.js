const whiteKeys = "1234567890qwertyuiopasdfghjklzxcvbnm";
const blackKeys = ["!", "@", "$", "%", "^", "*", "(", "Q", "W", "E", "T", "Y", "I", "O", "P", "S", "D", "G", "H", "J", "L", "Z", "C", "V", "B"];
const blackPattern = [0,1,3,4,5,7,8,10,11,12,14,15,17,18,19,21,22,24,25,26,28,29,31,32,33];

const piano = document.getElementById('piano');
const START_MIDI = 36;
const TOTAL_KEYS = 66;

// --- Tone.js sampler ---
const sampler = new Tone.Sampler({
  urls: {},
  release: 2,  // slightly longer release
  baseUrl: "soundfonts/Bright/",
  volume: -12     // half-volume (Tone.js uses decibels)
}).toDestination();

// Load all keys
for(let i = START_MIDI; i < START_MIDI + TOTAL_KEYS; i++){
  const note = Tone.Frequency(i, "midi").toNote();
  sampler.add(note, `key_${i}.mp3`);
}

// --- Maps ---
const keyMap = {};
const activeNotes = {};
const activePhysicalKeys = {};
const noteHistory = [];
let keyBuffer = [];
let bufferTimer = null;
const GROUP_WINDOW_MS = 10; // 100 ms window for grouping
let mouseDown = false;
// Header overlay elements (we keep the gradient box visible and toggle an internal `hero` mode)
const header = document.getElementById('headerOverlay');
const editToggle = document.getElementById('editToggle');
const backArrow = document.getElementById('backArrow');
const currentNoteElement = document.querySelector('.note');
const noteSubElement = document.querySelector('.note-sub');
const historyTextElement = document.querySelector('.history-text');
// history scrolling state
let historyContainer = document.querySelector('.note-history');
let userIsInteracting = false; // true while user scrolls
let resumeAutoOnPlay = true;   // when true, updateHistory will auto-scroll on updates
let scrollIdleTimer = null;



// Sustain indicator UI
const sustainIndicator = document.getElementById('sustainIndicator');
let sustainActive = false;
let sustainedNotes = [];

// Edit box overlay logic
const editBoxOverlay = document.getElementById('editBoxOverlay');
const editBoxTextarea = document.getElementById('editBoxTextarea');
const editBoxClose = document.getElementById('editBoxClose');
let editBoxOpen = false;

function openEditBox() {
  if (!editBoxOverlay || !editBoxTextarea) return;
  editBoxOverlay.classList.add('active');
  editBoxOverlay.style.display = '';
  editBoxOpen = true;
}

function closeEditBox() {
  if (!editBoxOverlay) return;
  editBoxOverlay.classList.remove('active');
  setTimeout(() => {
    editBoxOverlay.style.display = 'none';
  }, 300);
  editBoxOpen = false;
}

const editBoxGo = document.getElementById('editBoxGo');
const editBoxCopy = document.getElementById('editBoxCopy');
const notificationContainer = document.getElementById('notificationContainer');

if (editBoxGo && editBoxTextarea) {
  editBoxGo.addEventListener('click', () => {
    // Only allow valid piano characters, spaces, [], and mapped keys
    const validChars = new Set([
      ...Object.keys(keyMap),
      ...Object.keys(keyMap).map(c => c.toUpperCase()),
      ...Object.keys(keyMap).map(c => c.toLowerCase()),
      ' ', '[', ']','0','1','2','3','4','5','6','7','8','9'
    ]);
    let filtered = '';
    for (const ch of editBoxTextarea.value) {
      if (validChars.has(ch)) filtered += ch;
    }
    noteHistory.length = 0;
    for (const ch of filtered) noteHistory.push(ch);
    updateHistory();
    setHeroMode(true, true); // Always switch to key-mode (screen 1.3)
    closeEditBox();
  });
}

function showNotification(message, duration = 2200) {
  if (!notificationContainer) return;
  // Remove excess notifications
  while (notificationContainer.children.length >= 5) {
    notificationContainer.removeChild(notificationContainer.firstChild);
  }
  const notif = document.createElement('div');
  notif.className = 'notification';
  notif.innerHTML = `
    <div class="notification-progress"></div>
    <span>${message}</span>
    <button class="notification-close" title="Dismiss">✕</button>
  `;
  notificationContainer.appendChild(notif);
  setTimeout(() => notif.classList.add('show'), 10);
  // Animate progress bar
  const progress = notif.querySelector('.notification-progress');
  setTimeout(() => {
    if (progress) progress.style.width = '0%';
  }, 30);
  // Remove after duration
  let removeTimeout = setTimeout(() => {
    notif.classList.remove('show');
    setTimeout(() => notif.remove(), 300);
  }, duration);
  // Close button
  notif.querySelector('.notification-close').onclick = () => {
    clearTimeout(removeTimeout);
    notif.classList.remove('show');
    setTimeout(() => notif.remove(), 300);
  };
}

if (editBoxCopy && editBoxTextarea) {
  editBoxCopy.addEventListener('click', () => {
    editBoxTextarea.select();
    document.execCommand('copy');
    showNotification('Copied to clipboard');
  });
}

// Only allow edit box to open from the grid edit button in piano mode
const btnEditGrid = document.getElementById('btnEditGrid');
if (btnEditGrid) {
  btnEditGrid.addEventListener('click', () => {
    // Open edit box in both hero (screen 1.2) and key-mode (screen 1.3)
    if (header && (header.classList.contains('key-mode') || header.classList.contains('hero'))) {
      // Always pre-fill with current note history
      if (editBoxTextarea) editBoxTextarea.value = noteHistory.join('');
      openEditBox();
    }
  });
}
if (editBoxClose) {
  editBoxClose.addEventListener('click', closeEditBox);
}



function setSustain(on) {
  if (sustainActive === on) return;
  sustainActive = on;
  if (sustainIndicator) {
    sustainIndicator.textContent = on ? 'SUSTAIN: ON' : 'SUSTAIN: OFF';
    sustainIndicator.classList.toggle('sustain-on', on);
  }
  if (on) {
    // When sustain is turned on, clear any previously held notes
    sustainedNotes = [];
  } else {
    // When sustain is turned off, release all sustained notes (fade out)
    const uniqueNotes = [...new Set(sustainedNotes)];
    for (const note of uniqueNotes) {
      sampler.triggerRelease(note);
      // Remove pressed visual if key is not held
      if (!activePhysicalKeys[note]) {
        Object.values(keyMap).forEach(key => {
          if (key.dataset.note === note) {
            key.classList.remove('pressed');
          }
        });
      }
      activeNotes[note] = false;
    }
    sustainedNotes = [];
  }
}


// No click handler: sustain indicator is just UI

// Turn hero mode on/off. When on, the big centered title + right icons show. When off, default small sections show.
function setHeroMode(on, keyMode = false){
  if(!header) return;
  header.classList.remove('hero', 'key-mode');
  if(on && keyMode) {
    header.classList.add('key-mode');
  } else if(on) {
    header.classList.add('hero');
  }
}

// edit button toggles hero mode (persistent until back arrow)
if(editToggle){
  editToggle.addEventListener('click', ()=>{
    const isHero = header.classList.contains('hero');
    setHeroMode(!isHero);
  });
}

if(backArrow){ 
  backArrow.addEventListener('click', ()=> {
    setHeroMode(false);
    noteHistory.length = 0; // Clear history when going back
    updateHistory();
  }); 
}

function updateDisplay(note, keyChar) {
  if(currentNoteElement) {
    currentNoteElement.textContent = note;
  }
  if(noteSubElement) {
    noteSubElement.textContent = keyChar;
  }
}

function updateHistory() {
  if(historyTextElement) {
    // Join characters and wrap at exactly 30 characters
    const chars = noteHistory.join('');
    const lines = [];
    for(let i = 0; i < chars.length; i += 60) {
      lines.push(chars.slice(i, i + 60));
    }
    historyTextElement.textContent = lines.join('\n');

    // Auto-scroll to the bottom so the latest entry is visible
    // ensure we have a valid container reference (in case DOM was updated)
    if (!historyContainer) historyContainer = document.querySelector('.note-history');
    const container = historyContainer;
    if (container && !userIsInteracting && resumeAutoOnPlay) {
      // Allow the DOM to paint first
      requestAnimationFrame(() => {
        container.scrollTop = container.scrollHeight;
      });
    }
  }
}

// --- Grid buttons (right-side 2x2) ---
// The visual buttons exist in the DOM but per request only the Home button is implemented.
const btnHomeGrid = document.getElementById('btnHomeGrid');
if(btnHomeGrid){
  btnHomeGrid.addEventListener('click', ()=> {
    setHeroMode(false);
    noteHistory.length = 0; // Clear history when going home
    updateHistory();
  });
}

// Track manual scrolling so we can pause auto-scroll while the user is interacting
if (historyContainer) {
  historyContainer.addEventListener('scroll', () => {
    // mark as interacting only while actively scrolling
    userIsInteracting = true;
    if (scrollIdleTimer) clearTimeout(scrollIdleTimer);
    // reset after very short delay to catch end of scroll
    scrollIdleTimer = setTimeout(() => {
      userIsInteracting = false;
    }, 150); // much shorter delay
  }, { passive: true });
}

// --- White keys ---
const whiteNotes = [];
for(let i = START_MIDI; i < START_MIDI + TOTAL_KEYS; i++){
  const note = Tone.Frequency(i, "midi").toNote();
  if(!note.includes("#")) whiteNotes.push(note);
}

whiteKeys.split('').forEach((char,i)=>{
  if(i >= whiteNotes.length) return;
  const key = document.createElement('div');
  key.classList.add('white-key');
  key.dataset.note = whiteNotes[i];
  key.style.left = `${i*40}px`;

  const label = document.createElement('div');
  label.classList.add('label');
  label.innerText = char;
  key.appendChild(label);

  piano.appendChild(key);
  keyMap[char] = key;

  // Mouse & swipe
  key.addEventListener('mousedown', ()=>{ mouseDown = true; playNote(key, char); });
  key.addEventListener('mouseup', ()=>{ mouseDown = false; releaseNote(key); });
  key.addEventListener('mouseleave', ()=>{ if(mouseDown) releaseNote(key); });
  key.addEventListener('mouseenter', ()=>{ if(mouseDown) playNote(key, char); });
});

// --- Black keys ---
const blackNotes = [];
for(let i = START_MIDI; i < START_MIDI + TOTAL_KEYS; i++){
  const note = Tone.Frequency(i, "midi").toNote();
  if(note.includes("#")) blackNotes.push(note);
}

blackPattern.forEach((i, idx)=>{
  if(idx >= blackNotes.length || idx >= blackKeys.length) return;
  const key = document.createElement('div');
  key.classList.add('black-key');
  key.dataset.note = blackNotes[idx];
  key.style.left = `${i*40 + 28}px`;

  const label = document.createElement('div');
  label.classList.add('label');
  label.innerText = blackKeys[idx];
  key.appendChild(label);

  piano.appendChild(key);
  keyMap[blackKeys[idx]] = key;

  // Mouse & swipe
  key.addEventListener('mousedown', ()=>{ mouseDown = true; playNote(key, blackKeys[idx]); });
  key.addEventListener('mouseup', ()=>{ mouseDown = false; releaseNote(key); });
  key.addEventListener('mouseleave', ()=>{ if(mouseDown) releaseNote(key); });
  key.addEventListener('mouseenter', ()=>{ if(mouseDown) playNote(key, blackKeys[idx]); });
});

// --- Play / Release ---


function playNote(key, keyChar){
  const note = key.dataset.note;
  activeNotes[note] = true;
  key.classList.add('pressed');

  // Always triggerAttack, even if note is already active (allow stacking)
  sampler.triggerAttack(note);

  // If sustain is active, add to sustainedNotes (only notes played while sustain is on)
  if (sustainActive) {
    sustainedNotes.push(note);
  }

  // switch into key mode when any note is played
  setHeroMode(true, true);
  
  // Update the key display
  updateDisplay(note, keyChar || '');
  
  // Buffer key presses for grouping
  keyBuffer.push(keyChar || note[0]);
  if (bufferTimer) clearTimeout(bufferTimer);
  bufferTimer = setTimeout(() => {
    if (keyBuffer.length > 1) {
      // Group keys pressed together
      noteHistory.push('[' + keyBuffer.join('') + ']');
    } else if (keyBuffer.length === 1) {
      noteHistory.push(keyBuffer[0]);
    }
    keyBuffer = [];
    updateHistory();
  }, GROUP_WINDOW_MS);
  updateHistory();
}


function releaseNote(key){
  const note = key.dataset.note;
  if(!activeNotes[note]) return;

  if (sustainActive) {
    // If sustain is active, do not release sound, just remove pressed visual
    key.classList.remove('pressed');
    return;
  }

  activeNotes[note] = false;
  key.classList.remove('pressed');
  sampler.triggerRelease(note);
}

// --- Keyboard input (sticky-free) ---

document.addEventListener('keydown', e=>{
  if (editBoxOpen) return; // Disable piano input while edit box is open
  // Sustain on space
  if (e.code === 'Space' && !sustainActive) {
    setSustain(true);
    return;
  }

  if(activePhysicalKeys[e.code]) return;

  const key = keyMap[e.key];
  if(!key) return;

  activePhysicalKeys[e.code] = { keyChar: e.key, note: key.dataset.note };
  playNote(key, e.key);
});


document.addEventListener('keyup', e=>{
  if (editBoxOpen) return; // Disable piano input while edit box is open
  // Sustain off on space release
  if (e.code === 'Space' && sustainActive) {
    setSustain(false);
    return;
  }

  const info = activePhysicalKeys[e.code];
  if(!info) return;

  const key = keyMap[info.keyChar];
  if(key) releaseNote(key);

  delete activePhysicalKeys[e.code];
});

// --- Mouse swipe support ---
document.addEventListener('mouseup', ()=> mouseDown = false);
document.addEventListener('mouseleave', ()=> mouseDown = false);

piano.addEventListener('touchstart', (e)=>{
  mouseDown = true;
  const el = document.elementFromPoint(e.touches[0].clientX, e.touches[0].clientY);
  if(el && el.dataset.note) {
    const keyChar = el.querySelector('.label')?.innerText;
    playNote(el, keyChar);
  }
});

piano.addEventListener('touchmove', (e)=>{
  e.preventDefault();
  const el = document.elementFromPoint(e.touches[0].clientX, e.touches[0].clientY);
  if(el && el.dataset.note) {
    const keyChar = el.querySelector('.label')?.innerText;
    playNote(el, keyChar);
  }
});

piano.addEventListener('touchend', ()=> mouseDown = false);



