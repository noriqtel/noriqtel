/* ACLI Offline Simulator — engine
 * Drives entirely off ACLI_DATA (elements, commands, tree) parsed from the
 * Oracle Communications SBC ACLI Reference Guide (G49656-04).
 * No network calls. Works from file:// or any static host.
 */
(function(){
  "use strict";

  const screen = document.getElementById('screen');
  const input = document.getElementById('cmdInput');
  const promptLabel = document.getElementById('promptLabel');
  const modeBadge = document.getElementById('modeBadge');

  // ---- Defensive check: make sure the data file actually loaded ----
  if(!window.ACLI_DATA){
    document.body.innerHTML = `
      <div style="max-width:640px;margin:60px auto;padding:24px 28px;
        background:#161616;color:#e6e6e6;font-family:system-ui,sans-serif;
        border:1px solid #333;border-radius:10px;line-height:1.6;">
        <h2 style="color:#ff6b6b;margin-top:0;">Couldn't load the reference data</h2>
        <p><code>acli_data.js</code> did not load, so the simulator has no data to run on.</p>
        <p><b>Most likely fix:</b> make sure you fully <b>extracted the .zip file</b> first —
        don't open <code>index.html</code> from inside the zip/archive viewer. All four files
        (<code>index.html</code>, <code>app.js</code>, <code>styles.css</code>,
        <code>acli_data.js</code>) need to sit in the <b>same folder</b> on your actual disk.</p>
        <p>If you did extract it and this still shows up, open your browser's developer console
        (F12 → Console tab) and check for a red error mentioning <code>acli_data.js</code> —
        that will tell us exactly what's blocking it (e.g. a strict local-file security setting).</p>
        <p>As a reliable fallback, you can also serve the folder instead of double-clicking it:</p>
        <pre style="background:#0d0d0d;padding:10px 12px;border-radius:6px;overflow-x:auto;">cd path/to/acli-simulator
python3 -m http.server 8000</pre>
        <p>then open <code>http://localhost:8000</code> in your browser.</p>
      </div>`;
    return;
  }
  const D = window.ACLI_DATA;

  document.getElementById('subtitleLine').textContent =
    D.meta.subtitle + '  ·  ' + D.meta.source;
  document.getElementById('elCount').textContent = D.meta.element_count;
  document.getElementById('cmdCount').textContent = D.meta.command_count;

  // ---------------------------------------------------------------------
  // Output helpers
  // ---------------------------------------------------------------------
  function esc(s){
    return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }
  function printRaw(html){
    const d = document.createElement('div');
    d.className = 'line';
    d.innerHTML = html;
    screen.appendChild(d);
    screen.scrollTop = screen.scrollHeight;
  }
  function print(text, cls){
    printRaw(`<span class="${cls||''}">${esc(text)}</span>`);
  }
  function printEcho(promptText, cmdText){
    printRaw(`<span class="prompt-tag">${esc(promptText)}</span><span class="prompt-echo">${esc(cmdText)}</span>`);
  }
  function blank(){ printRaw('&nbsp;'); }
  function rule(){ print('─'.repeat(70), 'rule'); }

  function printDocCard(title, tagLine, bodyHtml){
    printRaw(`<div class="doc-card"><h3>${esc(title)}</h3>` +
      (tagLine? `<div class="param-meta">${esc(tagLine)}</div>` : '') +
      bodyHtml + `</div>`);
  }

  function wrapDesc(text){
    return text ? `<div class="kv">${esc(text)}</div>` : '';
  }

  // ---------------------------------------------------------------------
  // Local persistence — shared schema with the GUI console (gui.html)
  // ---------------------------------------------------------------------
  const STORAGE_KEY = 'sbc_lab_config_v1';
  const DEVICE_NAME = 'ORACLE-SBC-LAB';

  function storageAvailable(){
    try{
      const t = '__sbc_storage_test__';
      window.localStorage.setItem(t, '1');
      window.localStorage.removeItem(t);
      return true;
    }catch(e){ return false; }
  }
  const STORAGE_OK = storageAvailable();

  function persistStore(){
    if(!STORAGE_OK) return;
    try{
      const payload = {
        meta: { device: DEVICE_NAME, savedAt: new Date().toISOString(), source: 'acli-simulator' },
        store: state.store
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    }catch(e){ /* localStorage unavailable (e.g. some file:// contexts) — silently skip, export/import still works */ }
  }
  function loadPersistedStore(){
    if(!STORAGE_OK) return null;
    try{
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if(!raw) return null;
      const payload = JSON.parse(raw);
      return (payload && payload.store) ? payload : null;
    }catch(e){ return null; }
  }
  function exportConfigFile(){
    try{
      const payload = {
        meta: { device: DEVICE_NAME, exportedAt: new Date().toISOString(), source: 'acli-simulator' },
        store: state.store
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sbc-lab-config-${new Date().toISOString().slice(0,19).replace(/[:T]/g,'-')}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(()=>URL.revokeObjectURL(url), 2000);
    }catch(e){
      print(`% Export failed in this browser: ${e.message}. Try a different browser, or copy the output of "show running-config" manually.`, 'out-error');
    }
  }
  function importConfigFromObject(payload){
    if(!payload || typeof payload !== 'object' || !payload.store || typeof payload.store !== 'object'){
      print('% Import failed: file is not a valid SBC lab config export.', 'out-error');
      return false;
    }
    state.store = payload.store;
    persistStore();
    print(`Configuration imported (${payload.meta && payload.meta.exportedAt ? 'exported ' + payload.meta.exportedAt : 'unknown export date'}).`, 'out-dim');
    print('Type "show running-config" to review it.', 'out-dim');
    return true;
  }


  const HOST = 'ORACLE';
  const state = {
    phase: 'login-user',   // login-user -> login-pass -> exec -> priv -> config
    username: '',
    stack: [],              // config navigation stack
    store: {},              // saved element instances, keyed by full element db key -> array of {identifier,data}
    editing: null           // {frame} reference when editing an existing saved instance (replaces on done)
  };

  function currentPrivMode(){
    return state.phase === 'priv' || state.phase === 'config';
  }

  // ---------------------------------------------------------------------
  // Tree helpers
  // ---------------------------------------------------------------------
  function currentCategoryNode(){
    // walk stack collecting only 'category' frames from the root
    let node = D.tree;
    for(const f of state.stack){
      if(f.type === 'category') node = f.node;
    }
    return node;
  }
  function topFrame(){
    return state.stack.length ? state.stack[state.stack.length-1] : null;
  }

  function isMultipleInstance(def){
    const raw = (def.raw || '').toLowerCase();
    if(raw.includes('single instance') || raw.includes('single-instance')) return false;
    if(raw.includes('multiple instance') || raw.includes('multiple-instance')) return true;
    return true; // default assumption for SBC config elements
  }

  function elementRequiredIdKey(def){
    // Heuristic: first parameter named identifier/name is treated as the instance key
    const p = def.parameters.find(p => /^(identifier|name)$/i.test(p.name));
    return p ? p.name : (def.parameters[0] ? def.parameters[0].name : null);
  }

  // ---------------------------------------------------------------------
  // Prompt rendering
  // ---------------------------------------------------------------------
  function promptString(){
    if(state.phase === 'login-user') return 'login:';
    if(state.phase === 'login-pass') return 'password:';
    if(state.phase === 'exec') return `${HOST}>`;
    if(state.phase === 'priv') return `${HOST}#`;
    if(state.phase === 'config'){
      const f = topFrame();
      const name = f ? f.name : 'configure';
      return `${HOST}(${name})#`;
    }
    return '>';
  }
  function refreshPrompt(){
    promptLabel.textContent = promptString() + ' ';
    input.type = (state.phase === 'login-pass') ? 'password' : 'text';
    modeBadge.textContent = state.phase;
  }

  // ---------------------------------------------------------------------
  // Banner / guide
  // ---------------------------------------------------------------------
  function banner(){
    print(`Oracle Communications Session Border Controller — ACLI (simulated, offline)`, 'out-heading');
    print(`${D.meta.subtitle}`, 'out-dim');
    print(`Source document: ${D.meta.source}`, 'out-dim');
    blank();
    print(`This is a documentation-driven simulator: every command and configuration`, 'out-dim');
    print(`element below was parsed directly from the ACLI Reference Guide PDF you`, 'out-dim');
    print(`provided. Type "guide" any time for a walkthrough, or "?" for help.`, 'out-dim');
    blank();
  }

  function guide(){
    rule();
    print('QUICK TOUR', 'out-heading');
    print('  1. Log in with any username/password (this is a simulator).');
    print('  2. Type  enable                to reach privileged mode  (ORACLE#)');
    print('  3. Type  configure terminal    to enter configuration mode');
    print('  4. Type a category name (e.g. media-manager, session-router, security)');
    print('     to descend the config tree, or type an element name directly to');
    print('     start configuring it (e.g. realm-config).');
    print('  5. Inside an element: type "<parameter> <value>" to set a field,');
    print('     "show" to view current values, "no <parameter>" to reset a field,');
    print('     "done" to save and return, "exit" to leave without saving.');
    print('  6. Type  show running-config    any time to see everything configured.');
    print('  7. Type  help <name>  or click any item in the left sidebar to look up');
    print('     full documentation for any of the 214 commands / 234 config elements.');
    print('  8. Press Tab for completions, or "?" at any prompt for options.');
    print('  9. Click the "Scenarios" tab for guided, real-world walkthroughs —');
    print('     type "run scenario <name>" to have one typed into the terminal live.');
    rule();
    blank();
  }

  // ---------------------------------------------------------------------
  // Login flow
  // ---------------------------------------------------------------------
  function handleLogin(text){
    if(state.phase === 'login-user'){
      state.username = text.trim() || 'admin';
      state.phase = 'login-pass';
      return;
    }
    if(state.phase === 'login-pass'){
      state.phase = 'exec';
      blank();
      print(`Last login: simulated session for ${state.username}`, 'out-dim');
      banner();
      guide();
    }
  }

  // ---------------------------------------------------------------------
  // Documentation lookup (works from anywhere)
  // ---------------------------------------------------------------------
  function findElementKey(name){
    if(D.elements[name]) return name;
    // try matching by leaf segment
    const hit = Object.keys(D.elements).find(k => k.split('>').pop().trim() === name);
    return hit || null;
  }
  function findCommandKey(text){
    const norm = text.trim().toLowerCase();
    let best = null;
    for(const key of Object.keys(D.commands)){
      const k = key.toLowerCase();
      if(norm === k || norm.startsWith(k + ' ')){
        if(!best || key.length > best.length) best = key;
      }
    }
    return best;
  }

  function renderElementDoc(key){
    const e = D.elements[key];
    printDocCard(e.name, `configuration element  ·  path: ${e.path}`,
      wrapDesc(e.description) +
      (e.parameters.length ? `<div style="margin-top:8px;" class="param-meta">PARAMETERS (${e.parameters.length})</div>` : '') +
      e.parameters.map(p => `<div class="param-row"><span class="param-name">${esc(p.name)}</span> ` +
        `${p.default!=null?`<span class="param-meta">[default: ${esc(p.default)}]</span>`:''} ` +
        `${p.values!=null?`<span class="param-meta">[values: ${esc(p.values)}]</span>`:''}` +
        `<div class="kv">${esc(p.description)}</div></div>`).join('')
    );
  }
  function renderCommandDoc(key){
    const c = D.commands[key];
    printDocCard(c.name, 'ACLI command',
      wrapDesc(c.description) +
      (c.syntax? `<div class="param-meta" style="margin-top:6px;">SYNTAX</div><div class="kv">${esc(c.syntax)}</div>`:'') +
      (c.arguments.length? `<div class="param-meta" style="margin-top:6px;">ARGUMENTS</div>` +
        c.arguments.map(a=>`<div class="param-row">${a.name?`<span class="param-name">${esc(a.name)}</span> `:''}<div class="kv">${esc(a.description)}</div></div>`).join('') : '') +
      (c.example? `<div class="param-meta" style="margin-top:6px;">EXAMPLE</div><div class="kv">${esc(c.example)}</div>`:'')
    );
  }

  function helpLookup(term){
    if(!term){ print('Usage: help <command-or-element-name>', 'out-dim'); return; }
    const ek = findElementKey(term);
    const ck = findCommandKey(term);
    if(ek){ renderElementDoc(ek); return; }
    if(ck){ renderCommandDoc(ck); return; }
    print(`No documentation found for "${term}". Try the sidebar search.`, 'out-error');
  }

  // ---------------------------------------------------------------------
  // Config-tree instance data rendering
  // ---------------------------------------------------------------------
  function showFrameParams(frame){
    const def = frame.def;
    print(`${def.name}`, 'out-heading');
    if(!def.parameters.length){ print('  (no parameters documented)', 'out-dim'); return; }
    for(const p of def.parameters){
      const val = frame.data.hasOwnProperty(p.name) ? frame.data[p.name] :
        (p.default != null ? `${p.default}  (default)` : '');
      print(`  ${p.name.padEnd(28)} ${val}`, 'kv');
    }
  }

  function showRunningConfig(){
    const keys = Object.keys(state.store).filter(k => state.store[k].length);
    if(!keys.length){ print('(no configuration elements have been created yet)', 'out-dim'); return; }
    print('running-config', 'out-heading');
    for(const key of keys){
      const def = D.elements[key];
      for(const inst of state.store[key]){
        blank();
        print(`  ${def.name}`, 'out-accent');
        for(const [k,v] of Object.entries(inst.data)){
          print(`    ${k.padEnd(26)} ${v}`, 'kv');
        }
      }
    }
  }

  // ---------------------------------------------------------------------
  // Completion / listing helpers
  // ---------------------------------------------------------------------
  function listCategoryOptions(catNode){
    const cats = Object.keys(catNode.__categories__).sort();
    const els = Object.keys(catNode.__elements__).sort();
    if(cats.length){ print('Sub-menus:', 'out-dim'); cats.forEach(c=>print('  '+c)); }
    if(els.length){ print('Configuration elements:', 'out-dim'); els.forEach(e=>print('  '+e)); }
    print('Commands: show, select, exit, ?', 'out-dim');
  }
  function listElementOptions(def){
    print('Parameters:', 'out-dim');
    def.parameters.forEach(p=>print('  '+p.name));
    print('Commands: show, done, exit, no <parameter>, ?', 'out-dim');
  }

  // ---------------------------------------------------------------------
  // Top-level (exec/priv) command handling
  // ---------------------------------------------------------------------
  function handleTopLevel(text){
    const trimmed = text.trim();
    if(!trimmed) return;
    const tokens = trimmed.split(/\s+/);
    const cmd0 = tokens[0].toLowerCase();

    if(cmd0 === 'guide'){ guide(); return; }
    if(cmd0 === 'clear' || cmd0 === 'cls'){ screen.innerHTML=''; return; }
    if(cmd0 === 'help' || cmd0 === '?'){
      if(tokens.length>1) helpLookup(tokens.slice(1).join(' '));
      else {
        print('Type "guide" for a walkthrough. Try: enable, configure terminal, show version,');
        print('show running-config, help <name>, search via the sidebar.');
      }
      return;
    }
    if(cmd0 === 'enable'){
      if(state.phase === 'exec'){ state.phase = 'priv'; print('', ''); }
      else print('Already in privileged mode.', 'out-dim');
      return;
    }
    if(cmd0 === 'exit' || cmd0 === 'logout'){
      if(state.phase === 'priv'){ state.phase = 'exec'; return; }
      if(state.phase === 'exec'){
        print('Logging out…', 'out-dim');
        Object.assign(state, {phase:'login-user', username:'', stack:[]});
        blank();
        return;
      }
    }
    if(trimmed.toLowerCase() === 'configure terminal' || trimmed.toLowerCase()==='conf t' || trimmed.toLowerCase()==='configure'){
      if(!currentPrivMode()){ print('% Command authorization failed — type "enable" first.', 'out-error'); return; }
      state.phase = 'config'; state.stack = [];
      print('Entering configuration mode.', 'out-dim');
      return;
    }
    if(cmd0 === 'show' && tokens[1] === 'running-config'){ showRunningConfig(); return; }
    if(cmd0 === 'save-config'){
      persistStore();
      if(STORAGE_OK){
        print('Configuration saved locally (browser storage).', 'out-dim');
        print('Use the "Export Config" button above to also save it as a file on your computer.', 'out-dim');
      } else {
        print('Browser storage isn\'t available for file:// pages, so nothing was auto-saved.', 'out-error');
        print('Click "Export Config" above now to save your work as a file instead.', 'out-dim');
      }
      return;
    }
    if(cmd0 === 'activate-config'){
      persistStore();
      print('Configuration activated. (Simulated — no live hardware is affected.)', 'out-dim');
      return;
    }
    if(cmd0 === 'export-config'){ exportConfigFile(); print('Downloading configuration file…', 'out-dim'); return; }
    if(trimmed.toLowerCase().startsWith('run scenario ')){
      const id = trimmed.trim().split(/\s+/).slice(2).join(' ');
      runScenario(id);
      return;
    }
    if(cmd0 === 'reset-lab'){
      state.store = {};
      persistStore();
      print('Lab configuration cleared.', 'out-dim');
      return;
    }

    // generic documentation-backed command dispatch
    const key = findCommandKey(trimmed);
    if(key){
      renderCommandDoc(key);
      print('(reference output from documentation — this offline simulator does not run on live hardware)', 'out-dim');
      return;
    }
    print(`% Unrecognized command: "${trimmed}". Type ? for help, or "help <name>" to look up documentation.`, 'out-error');
  }


  // ---------------------------------------------------------------------
  // Config-mode command handling
  // ---------------------------------------------------------------------
  function handleConfig(text){
    const trimmed = text.trim();
    if(!trimmed) return;
    const tokens = trimmed.split(/\s+/);
    const cmd0 = tokens[0];
    const cmd0l = cmd0.toLowerCase();
    const frame = topFrame();

    // ---- inside an element instance ----
    if(frame && frame.type === 'element'){
      const def = frame.def;
      if(cmd0l === 'show'){ showFrameParams(frame); return; }
      if(cmd0l === 'help'){ helpLookup(tokens.slice(1).join(' ') || def.name); return; }
      if(cmd0l === '?' ){ listElementOptions(def); return; }
      if(cmd0l === 'done'){
        const idKey = elementRequiredIdKey(def);
        const idVal = idKey ? (frame.data[idKey] || `instance-${(state.store[frame.key]||[]).length+1}`) : null;
        state.store[frame.key] = state.store[frame.key] || [];
        if(frame.editIndex != null){
          state.store[frame.key][frame.editIndex] = {identifier: idVal, data: frame.data};
        } else {
          state.store[frame.key].push({identifier: idVal, data: frame.data});
        }
        print(`${def.name} saved.`, 'out-dim');
        persistStore();
        state.stack.pop();
        return;
      }
      if(cmd0l === 'exit'){
        const hasChanges = Object.keys(frame.data).length > 0 && frame.editIndex == null;
        if(hasChanges) print('Uncommitted changes discarded (use "done" to save).', 'out-dim');
        state.stack.pop();
        return;
      }
      if(cmd0l === 'no'){
        const p = tokens[1];
        if(!p){ print('Usage: no <parameter>', 'out-dim'); return; }
        delete frame.data[p];
        print(`${p} reset to default.`, 'out-dim');
        return;
      }
      // treat as "<parameter> <value...>"
      const paramDef = def.parameters.find(p => p.name.toLowerCase() === cmd0l);
      if(paramDef){
        const val = tokens.slice(1).join(' ');
        if(!val){ print(`Usage: ${paramDef.name} <value>`, 'out-dim'); return; }
        if(paramDef.values && /\|/.test(paramDef.values) && !/min:|max:/i.test(paramDef.values)){
          const choices = paramDef.values.split('|').map(s=>s.trim().toLowerCase());
          if(choices.length <= 12 && !choices.includes(val.toLowerCase())){
            print(`% Warning: "${val}" is not in documented values (${paramDef.values}). Setting anyway.`, 'out-error');
          }
        }
        frame.data[paramDef.name] = val;
        return;
      }
      print(`% Unknown parameter "${cmd0}" for ${def.name}. Type ? to list parameters.`, 'out-error');
      return;
    }

    // ---- at a category node ----
    const catNode = currentCategoryNode();
    if(cmd0l === 'help'){
      helpLookup(tokens.slice(1).join(' '));
      return;
    }
    if(cmd0l === 'show' && tokens[1] === 'running-config'){ showRunningConfig(); return; }
    if(cmd0l === 'exit'){
      if(state.stack.length){ state.stack.pop(); }
      else { state.phase = 'priv'; }
      return;
    }
    if(cmd0l === 'show'){ listCategoryOptions(catNode); return; }
    if(cmd0l === '?'){ listCategoryOptions(catNode); return; }
    if(cmd0l === 'select'){
      const target = tokens[1];
      const elKey = target && catNode.__elements__[target];
      if(!elKey){ print('Usage: select <element-name>', 'out-dim'); return; }
      const insts = state.store[elKey] || [];
      if(!insts.length){ print(`No existing ${target} instances. Type "${target}" to create one.`, 'out-dim'); return; }
      print(`Existing ${target} instances:`, 'out-dim');
      insts.forEach((inst,i)=>print(`  [${i}] ${inst.identifier}`));
      const which = tokens[2];
      if(which != null && insts[which]){
        const def = D.elements[elKey];
        state.stack.push({type:'element', name: elKey.split('>').pop().trim(), key: elKey, def, data: Object.assign({}, insts[which].data), editIndex: Number(which)});
      } else {
        print('Add an index to edit, e.g.: select ' + target + ' 0', 'out-dim');
      }
      return;
    }

    if(catNode.__elements__[cmd0]){
      const elKey = catNode.__elements__[cmd0];
      const def = D.elements[elKey];
      const rest = tokens.slice(1).join(' ');
      const data = {};
      const idKey = elementRequiredIdKey(def);
      if(rest && idKey) data[idKey] = rest;
      state.stack.push({type:'element', name: cmd0, key: elKey, def, data});
      print(`Creating new ${cmd0} instance. Type parameters, then "done" to save.`, 'out-dim');
      return;
    }
    if(catNode.__categories__[cmd0]){
      state.stack.push({type:'category', name: cmd0, node: catNode.__categories__[cmd0]});
      return;
    }
    print(`% Unrecognized sub-menu or element: "${cmd0}". Type ? to list options.`, 'out-error');
  }

  // ---------------------------------------------------------------------
  // Input dispatcher
  // ---------------------------------------------------------------------
  function handleInput(text){
    const promptText = promptString() + ' ';
    printEcho(promptText, state.phase==='login-pass' ? '•'.repeat(text.length) : text);
    if(state.phase === 'login-user' || state.phase === 'login-pass'){ handleLogin(text); refreshPrompt(); return; }
    if(state.phase === 'exec' || state.phase === 'priv'){ handleTopLevel(text); refreshPrompt(); return; }
    if(state.phase === 'config'){ handleConfig(text); refreshPrompt(); return; }
  }

  input.addEventListener('keydown', (ev)=>{
    if(ev.key === 'Enter'){
      const v = input.value;
      input.value='';
      handleInput(v);
    } else if(ev.key === 'Tab'){
      ev.preventDefault();
      doTabComplete();
    }
  });

  function candidatesForCurrentContext(){
    if(state.phase==='exec' || state.phase==='priv'){
      const base = Object.keys(D.commands);
      return base.concat(['enable','exit','help','guide','clear','configure terminal']);
    }
    if(state.phase==='config'){
      const frame = topFrame();
      if(frame && frame.type==='element'){
        return frame.def.parameters.map(p=>p.name).concat(['show','done','exit','no']);
      }
      const catNode = currentCategoryNode();
      return Object.keys(catNode.__categories__).concat(Object.keys(catNode.__elements__)).concat(['show','exit','select']);
    }
    return [];
  }
  function doTabComplete(){
    const val = input.value;
    const lastSpace = val.lastIndexOf(' ');
    const partial = (lastSpace === -1 ? val : val.slice(lastSpace+1));
    if(!partial) return;
    const cands = candidatesForCurrentContext().filter(c => c.toLowerCase().startsWith(partial.toLowerCase()));
    if(cands.length === 1){
      input.value = val.slice(0, lastSpace+1) + cands[0] + ' ';
    } else if(cands.length > 1){
      print(cands.join('   '), 'out-dim');
    }
  }

  // ---------------------------------------------------------------------
  // Sidebar: tree / commands / search
  // ---------------------------------------------------------------------
  const sideList = document.getElementById('sideList');
  const searchBox = document.getElementById('searchBox');
  const searchInput = document.getElementById('searchInput');
  const tabs = document.querySelectorAll('.side-tabs button');

  function jumpToElement(key){
    // reset to config mode at root, then descend along the element's path
    const def = D.elements[key];
    if(state.phase !== 'config'){ state.phase='config'; }
    state.stack = [];
    const segs = def.path.split('>').map(s=>s.trim()).filter(s=>s!=='configure terminal');
    let node = D.tree;
    for(let i=0;i<segs.length-1;i++){
      const s = segs[i];
      if(node.__categories__[s]){
        state.stack.push({type:'category', name:s, node: node.__categories__[s]});
        node = node.__categories__[s];
      }
    }
    state.stack.push({type:'element', name: segs[segs.length-1] || key, key, def, data:{}});
    refreshPrompt();
    blank();
    print(`# jumped to ${def.name}`, 'out-dim');
    showFrameParams(topFrame());
    input.focus();
  }
  function runTopCommandFromSidebar(key){
    if(state.phase==='login-user'||state.phase==='login-pass'){ return; }
    if(state.phase==='config'){ state.phase='priv'; state.stack=[]; }
    if(state.phase==='exec') state.phase='priv';
    refreshPrompt();
    printEcho(promptString()+' ', key);
    renderCommandDoc(key);
    input.focus();
  }

  function buildTreeUI(){
    sideList.innerHTML='';
    const root = document.createElement('div');
    root.className='side-tree';
    root.appendChild(renderTreeNode(D.tree, 'configure terminal', true));
    sideList.appendChild(root);
  }
  function renderTreeNode(node, label, isRoot){
    const wrap = document.createElement('div');
    wrap.className = isRoot ? '' : 'tnode';
    const lbl = document.createElement('div');
    lbl.className='tnode-label';
    const catKeys = Object.keys(node.__categories__).sort();
    const elKeys = Object.keys(node.__elements__).sort();
    const hasChildren = catKeys.length || elKeys.length;
    lbl.innerHTML = (hasChildren? `<span class="arrow">▶</span>`:`<span class="arrow"></span>`) + esc(label);
    wrap.appendChild(lbl);
    const childWrap = document.createElement('div');
    childWrap.className='tnode-children';
    catKeys.forEach(c=> childWrap.appendChild(renderTreeNode(node.__categories__[c], c, false)));
    elKeys.forEach(e=>{
      const leaf = document.createElement('div');
      leaf.className='tnode';
      const l2 = document.createElement('div');
      l2.className='tnode-label leaf';
      l2.innerHTML = `<span class="arrow"></span>${esc(e)}`;
      l2.onclick = (ev)=>{ ev.stopPropagation(); jumpToElement(node.__elements__[e]); };
      leaf.appendChild(l2);
      childWrap.appendChild(leaf);
    });
    wrap.appendChild(childWrap);
    if(hasChildren){
      lbl.onclick = ()=>{
        childWrap.classList.toggle('open');
        lbl.querySelector('.arrow').classList.toggle('open');
      };
    }
    return wrap;
  }

  function buildCommandsUI(){
    sideList.innerHTML='';
    Object.keys(D.commands).sort().forEach(k=>{
      const it = document.createElement('div');
      it.className='side-item';
      it.innerHTML = `<span>${esc(k)}</span><span class="tag">cmd</span>`;
      it.onclick = ()=> runTopCommandFromSidebar(k);
      sideList.appendChild(it);
    });
  }

  function buildSearchUI(query){
    sideList.innerHTML='';
    if(!query){ print; return; }
    const q = query.toLowerCase();
    const results = [];
    for(const k of Object.keys(D.elements)){
      const e = D.elements[k];
      if(k.toLowerCase().includes(q) || (e.description||'').toLowerCase().includes(q)){
        results.push({key:k, type:'element', label:k});
      }
    }
    for(const k of Object.keys(D.commands)){
      const c = D.commands[k];
      if(k.toLowerCase().includes(q) || (c.description||'').toLowerCase().includes(q)){
        results.push({key:k, type:'command', label:k});
      }
    }
    results.slice(0,200).forEach(r=>{
      const it = document.createElement('div');
      it.className='side-item';
      it.innerHTML = `<span>${esc(r.label)}</span><span class="tag">${r.type}</span>`;
      it.onclick = ()=> r.type==='element' ? jumpToElement(r.key) : runTopCommandFromSidebar(r.key);
      sideList.appendChild(it);
    });
    if(!results.length){
      sideList.innerHTML = `<div class="side-item">No matches</div>`;
    }
  }

  // ---------------------------------------------------------------------
  // Guided real-world scenarios — load a genuine deployment walkthrough
  // ---------------------------------------------------------------------
  const SCENARIOS = [
    {
      id: 'basic-sip-trunk',
      title: 'Basic SIP Trunk to a Provider',
      description: 'The most common real deployment: a realm, SIP interface, and session agent for a single ITSP trunk.',
      steps: [
        { cmd: 'configure terminal', why: 'Enter configuration mode.' },
        { cmd: 'media-manager', why: 'Realms live under the media-manager menu.' },
        { cmd: 'realm-config', why: 'Start creating the realm for this provider.' },
        { cmd: 'identifier ITSP-Realm', why: 'Give the realm a name you\'ll reference everywhere else.' },
        { cmd: 'addr-prefix 0.0.0.0', why: 'Open prefix — the provider\'s address range gets locked down via ACL separately.' },
        { cmd: 'network-interfaces M00:0', why: 'Attach the realm to the physical/network interface facing the provider.' },
        { cmd: 'done', why: 'Save the realm.' },
        { cmd: 'exit', why: 'Back to media-manager.' },
        { cmd: 'exit', why: 'Back to configure.' },
        { cmd: 'session-router', why: 'Session agents and SIP interfaces live here.' },
        { cmd: 'sip-interface', why: 'Create the SIP listener for this realm.' },
        { cmd: 'realm-id ITSP-Realm', why: 'Tie this SIP interface to the realm you just built.' },
        { cmd: 'done', why: 'Save the SIP interface.' },
        { cmd: 'exit', why: 'Back to session-router.' },
        { cmd: 'session-agent', why: 'Create the known next-hop entry for the provider.' },
        { cmd: 'hostname 203.0.113.50', why: 'The provider\'s SIP signaling address — a real, specific peer, not "any."' },
        { cmd: 'ip-address 203.0.113.50', why: 'Same address, used for actual routing/matching.' },
        { cmd: 'port 5060', why: 'Standard SIP port most providers use for non-TLS trunks.' },
        { cmd: 'realm-id ITSP-Realm', why: 'This agent belongs to the realm you built.' },
        { cmd: 'done', why: 'Save the session agent.' },
      ],
    },
    {
      id: 'realm-security',
      title: 'Locking Down a Public-Facing Realm',
      description: 'A realm alone is wide open. This walks through adding an access-control entry to restrict it to a known provider range.',
      steps: [
        { cmd: 'configure terminal', why: 'Enter configuration mode.' },
        { cmd: 'security', why: 'Access control lives under the security menu.' },
        { cmd: 'access-control', why: 'Create a new static ACL entry.' },
        { cmd: 'realm-id ITSP-Realm', why: 'Scope this ACL to the realm you built earlier.' },
        { cmd: 'source-address 203.0.113.0/24', why: 'Only this provider\'s documented address range is allowed in.' },
        { cmd: 'done', why: 'Save the ACL entry.' },
      ],
    },
    {
      id: 'ha-pair',
      title: 'Bringing Up an HA Pair',
      description: 'The core commands for pairing two SBCs into an active/standby high-availability node.',
      steps: [
        { cmd: 'configure terminal', why: 'Enter configuration mode.' },
        { cmd: 'system', why: 'Redundancy configuration lives under system.' },
        { cmd: 'redundancy', why: 'Start the HA node configuration.' },
        { cmd: 'health-check-interface M00:0', why: 'Interface used to monitor this box\'s own health.' },
        { cmd: 'peer', why: 'Define the standby peer relationship.' },
        { cmd: 'name standby-sbc', why: 'A label identifying the peer box.' },
        { cmd: 'address 10.10.1.2', why: 'The peer\'s address for HA heartbeat/sync traffic.' },
        { cmd: 'done', why: 'Save the peer definition.' },
        { cmd: 'done', why: 'Save the redundancy configuration.' },
      ],
    },
  ];

  let scenarioRunAbort = false;

  function buildScenariosUI(){
    sideList.innerHTML='';
    SCENARIOS.forEach(sc => {
      const it = document.createElement('div');
      it.className='side-item';
      it.style.cssText = 'flex-direction:column; align-items:flex-start; gap:4px; padding:10px 12px;';
      it.innerHTML = `<div style="display:flex; justify-content:space-between; width:100%;">
        <b>${esc(sc.title)}</b><span class="tag">${sc.steps.length} steps</span></div>
        <div class="out-dim" style="font-size:11px; line-height:1.5;">${esc(sc.description)}</div>`;
      it.onclick = ()=> presentScenario(sc);
      sideList.appendChild(it);
    });
  }

  function presentScenario(sc){
    blank(); rule();
    print(`GUIDED SCENARIO: ${sc.title}`, 'out-heading');
    print(sc.description, 'out-dim');
    blank();
    print('Commands (with why each one matters):', 'out-dim');
    sc.steps.forEach((s,i) => {
      print(`  ${i+1}. ${s.cmd}`, 'out-accent');
      print(`     — ${s.why}`, 'out-dim');
    });
    blank();
    print(`Type "run scenario ${sc.id}" to have these typed into the terminal for you, live —`, 'out-dim');
    print(`or work through them yourself using what you've learned.`, 'out-dim');
    rule();
  }

  async function runScenario(id){
    const sc = SCENARIOS.find(s => s.id === id);
    if(!sc){ print(`% Unknown scenario "${id}". Check the Scenarios tab for valid names.`, 'out-error'); return; }
    if(state.phase !== 'priv'){
      print('% Run this from the ORACLE# prompt (type "exit" to leave configure mode first, or "enable" if not privileged) — the scenario issues its own "configure terminal".', 'out-error');
      return;
    }
    print(`Running scenario: ${sc.title} — watch the terminal below.`, 'out-dim');
    scenarioRunAbort = false;
    for(const s of sc.steps){
      if(scenarioRunAbort) break;
      await new Promise(r => setTimeout(r, 350));
      input.value = s.cmd;
      handleInput(s.cmd);
      input.value = '';
    }
    if(!scenarioRunAbort) print(`Scenario complete. Type "show running-config" to review what was built.`, 'out-dim');
  }

  tabs.forEach(btn=>{
    btn.onclick = ()=>{
      tabs.forEach(b=>b.classList.remove('active'));
      btn.classList.add('active');
      const tab = btn.dataset.tab;
      searchBox.style.display = tab==='search' ? 'block' : 'none';
      if(tab==='tree') buildTreeUI();
      if(tab==='commands') buildCommandsUI();
      if(tab==='scenarios') buildScenariosUI();
      if(tab==='search'){ sideList.innerHTML=''; searchInput.focus(); }
    };
  });
  searchInput.addEventListener('input', ()=> buildSearchUI(searchInput.value.trim()));

  document.getElementById('menuBtn').onclick = ()=>{
    document.getElementById('sidebar').classList.toggle('open');
  };

  function wireImportExportButtons(){
    const exportBtn = document.getElementById('exportBtn');
    const importBtn = document.getElementById('importBtn');
    const importInput = document.getElementById('importFile');
    const resetBtn = document.getElementById('resetLabBtn');
    if(exportBtn) exportBtn.onclick = exportConfigFile;
    if(importBtn && importInput){
      importBtn.onclick = () => importInput.click();
      importInput.onchange = (ev) => {
        const file = ev.target.files[0];
        if(!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try{
            const payload = JSON.parse(reader.result);
            importConfigFromObject(payload);
          }catch(e){
            print('% Import failed: could not parse that file as JSON.', 'out-error');
          }
        };
        reader.readAsText(file);
        importInput.value = '';
      };
    }
    if(resetBtn){
      resetBtn.onclick = () => {
        if(confirm('Clear all saved lab configuration? This cannot be undone.')){
          state.store = {};
          persistStore();
          print('Lab configuration cleared.', 'out-dim');
        }
      };
    }
  }

  // ---------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------
  window.addEventListener('error', (ev)=>{
    try{
      print(`[Simulator error] ${ev.message} (${ev.filename}:${ev.lineno})`, 'out-error');
    }catch(e){ /* last resort: nothing more we can do */ }
  });

  try{ buildTreeUI(); }catch(e){ print(`[Sidebar build error] ${e.message}`, 'out-error'); }
  const persisted = loadPersistedStore();
  if(persisted && persisted.store && Object.keys(persisted.store).length){
    state.store = persisted.store;
  }
  wireImportExportButtons();
  try{
    print(`Oracle Communications SBC — ACLI Simulator (offline)`, 'out-heading');
    print(`Please log in.`, 'out-dim');
    if(persisted && persisted.store && Object.keys(persisted.store).length){
      print(`(Loaded a saved lab configuration from this browser — type "show running-config" after logging in to review it.)`, 'out-dim');
    }
    if(!STORAGE_OK){
      print(`Note: auto-save between visits isn't available when opening this file directly`, 'out-dim');
      print(`(your browser blocks that for file:// pages). Use the "Export Config" button`, 'out-dim');
      print(`above to save your work as a file, and "Import Config" to load it back —`, 'out-dim');
      print(`that works regardless. Serving this folder via a local web server instead`, 'out-dim');
      print(`(e.g. "python3 -m http.server") also enables auto-save.`, 'out-dim');
    }
    refreshPrompt();
    input.focus();
  }catch(e){
    print(`[Simulator error during startup] ${e.message}`, 'out-error');
  }

})();
