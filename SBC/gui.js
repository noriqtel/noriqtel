/* Oracle SBC — Configuration Console (GUI)
 * Shares the exact same config-store schema and localStorage key as the
 * ACLI simulator (index.html), so a config built here shows up there via
 * "show running-config" and vice versa — export/import files are
 * interchangeable between the two tools.
 */
(function(){
  "use strict";
  window.__GUI_LOADED__ = true;

  if(!window.ACLI_DATA){
    document.body.innerHTML = `<div style="max-width:640px;margin:60px auto;padding:24px 28px;
      background:#22262b;color:#e8ecef;font-family:system-ui,sans-serif;border-radius:10px;line-height:1.6;">
      <h2 style="color:#e0714a;margin-top:0;">Couldn't load the reference data</h2>
      <p><code>acli_data.js</code> didn't load. Extract the zip fully, then open
      <code>gui.html</code> from that folder (not from inside the zip viewer).</p></div>`;
    window.__GUI_BOOTED__ = true;
    return;
  }
  const D = window.ACLI_DATA;

  window.addEventListener('error', (ev)=>{
    try{
      const d = document.createElement('div');
      d.style.cssText = 'background:#fdecea;color:#8a2e1e;padding:10px 14px;border-radius:8px;margin:12px 0;font-size:12.5px;';
      d.textContent = `Console error: ${ev.message}`;
      document.getElementById('mainPanel').prepend(d);
    }catch(e){}
  });

  const STORAGE_KEY = 'sbc_lab_config_v1';
  const DEVICE_NAME = 'ORACLE-SBC-LAB';

  function storageAvailable(){
    try{
      window.localStorage.setItem('__t__','1');
      window.localStorage.removeItem('__t__');
      return true;
    }catch(e){ return false; }
  }
  const STORAGE_OK = storageAvailable();

  let store = {}; // elementKey -> [{identifier, data}]
  function loadStore(){
    if(!STORAGE_OK) return;
    try{
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if(raw){
        const payload = JSON.parse(raw);
        if(payload && payload.store) store = payload.store;
      }
    }catch(e){}
  }
  function persistStore(){
    setDirty(false);
    if(!STORAGE_OK) return;
    try{
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        meta: { device: DEVICE_NAME, savedAt: new Date().toISOString(), source: 'gui-console' },
        store
      }));
    }catch(e){}
  }
  function setDirty(isDirty){
    const pill = document.getElementById('dirtyPill');
    if(!pill) return;
    pill.textContent = isDirty ? 'Unsaved changes' : 'All changes saved';
    pill.classList.toggle('dirty', !!isDirty);
  }

  function esc(s){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

  // ---------------------------------------------------------------------
  // Navigation state
  // ---------------------------------------------------------------------
  let currentPath = []; // array of category name segments from root
  let currentElementKey = null; // set when viewing an element's instance list

  function nodeAtPath(path){
    let node = D.tree;
    for(const seg of path){
      if(!node.__categories__[seg]) return null;
      node = node.__categories__[seg];
    }
    return node;
  }

  // ---------------------------------------------------------------------
  // Navigation tree (left pane) — mirrors the ACLI config tree, like the
  // real Session Element Manager's navigation pane
  // ---------------------------------------------------------------------
  function buildNav(){
    const nav = document.getElementById('navTree');
    nav.innerHTML = '';
    nav.appendChild(renderNavNode(D.tree, 'configure', [], true));
  }
  function renderNavNode(node, label, path, isRoot){
    const wrap = document.createElement('div');
    wrap.className = 'nav-node';
    const catKeys = Object.keys(node.__categories__).sort();
    const elKeys = Object.keys(node.__elements__).sort();
    const hasChildren = catKeys.length || elKeys.length;

    if(!isRoot){
      const lbl = document.createElement('div');
      lbl.className = 'nav-label';
      lbl.innerHTML = (hasChildren ? `<span class="arrow">&#9654;</span>` : `<span class="arrow"></span>`) + esc(label);
      lbl.onclick = () => {
        childWrap.classList.toggle('open');
        lbl.querySelector('.arrow').classList.toggle('open');
        selectCategory(path);
        highlightNav(lbl);
      };
      wrap.appendChild(lbl);
      wrap._label = lbl;
    }

    const childWrap = document.createElement('div');
    childWrap.className = isRoot ? '' : 'nav-children';
    const elKeySetForNav = new Set(elKeys);
    catKeys.forEach(c => {
      if(elKeySetForNav.has(c)) return; // element card/leaf takes priority; reachable via its own "related sub-elements"
      childWrap.appendChild(renderNavNode(node.__categories__[c], c, path.concat(c), false));
    });
    elKeys.forEach(e => {
      const elKey = node.__elements__[e];
      const insts = store[elKey] || [];
      const hasSubcategory = !!node.__categories__[e];
      const leaf = document.createElement('div');
      leaf.className = 'nav-label leaf' + (insts.length ? ' has-instances' : '');
      if(insts.length) leaf.setAttribute('data-count', insts.length);
      leaf.innerHTML = `<span class="arrow"></span>${esc(e)}${hasSubcategory ? ' &#128194;' : ''}`;
      leaf.onclick = (ev) => {
        ev.stopPropagation();
        selectElement(elKey, path, hasSubcategory ? path.concat(e) : null);
        highlightNav(leaf);
      };
      leaf._elKey = elKey;
      childWrap.appendChild(leaf);
    });
    wrap.appendChild(childWrap);
    return wrap;
  }
  function highlightNav(el){
    document.querySelectorAll('.nav-label.active').forEach(n => n.classList.remove('active'));
    el.classList.add('active');
  }
  function refreshNavCounts(){
    document.querySelectorAll('.nav-label.leaf').forEach(leaf => {
      const insts = store[leaf._elKey] || [];
      leaf.classList.toggle('has-instances', insts.length > 0);
      if(insts.length) leaf.setAttribute('data-count', insts.length);
      else leaf.removeAttribute('data-count');
    });
  }

  // ---------------------------------------------------------------------
  // Main panel — category view (card grid)
  // ---------------------------------------------------------------------
  function selectCategory(path){
    currentPath = path;
    currentElementKey = null;
    renderBreadcrumb();
    const node = nodeAtPath(path);
    const list = document.getElementById('objectList');
    list.innerHTML = '';

    const header = document.createElement('div');
    header.className = 'obj-header';
    header.innerHTML = `<div><h2>${path.length ? esc(path[path.length-1]) : 'Configuration'}</h2>
      <p>Select a sub-menu or configuration element below — this mirrors the same menu structure as the ACLI's configure terminal tree.</p></div>`;
    list.appendChild(header);

    const grid = document.createElement('div');
    grid.className = 'card-grid';
    const catKeys = Object.keys(node.__categories__).sort();
    const elKeys = Object.keys(node.__elements__).sort();
    const elKeySet = new Set(elKeys);

    catKeys.forEach(c => {
      // If a category shares its name with an actual configuration element at this
      // same level (very common — e.g. "media-manager" the category also has a
      // "media-manager" element for its own global settings), the element card
      // takes priority so clicking it opens that element's instances directly.
      // Its sub-elements remain reachable from inside that element's own view.
      if(elKeySet.has(c)) return;
      const child = node.__categories__[c];
      const childElCount = Object.keys(child.__elements__).length;
      const card = document.createElement('div');
      card.className = 'obj-card';
      card.innerHTML = `<div class="card-icon">&#128193;</div><div class="card-title">${esc(c)}</div>
        <div class="card-sub">Sub-menu</div><span class="card-count">${childElCount} element${childElCount===1?'':'s'}</span>`;
      card.onclick = () => selectCategory(path.concat(c));
      grid.appendChild(card);
    });
    elKeys.forEach(e => {
      const elKey = node.__elements__[e];
      const el = D.elements[elKey];
      const insts = store[elKey] || [];
      const hasSubcategory = !!node.__categories__[e];
      const card = document.createElement('div');
      card.className = 'obj-card';
      card.innerHTML = `<div class="card-icon">&#9881;&#65039;</div><div class="card-title">${esc(e)}${hasSubcategory ? ' <span title="Has related sub-elements">&#128194;</span>' : ''}</div>
        <div class="card-sub">${el ? el.parameters.length : 0} parameters</div>
        <span class="card-count">${insts.length} configured</span>`;
      card.onclick = () => selectElement(elKey, path, hasSubcategory ? path.concat(e) : null);
      grid.appendChild(card);
    });

    if(!catKeys.length && !elKeys.length){
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'Nothing here yet.';
      list.appendChild(empty);
    } else {
      list.appendChild(grid);
    }
  }

  function renderBreadcrumb(){
    const bc = document.getElementById('breadcrumb');
    const parts = ['configure'].concat(currentPath);
    if(currentElementKey){
      const leafLabel = currentElementKey.split('>').pop().trim();
      parts.push(leafLabel);
    }
    bc.innerHTML = parts.map((p,i) => i === parts.length-1 ? `<b>${esc(p)}</b>` : esc(p)).join(' &rsaquo; ');
  }

  // ---------------------------------------------------------------------
  // Main panel — element instance list view
  // ---------------------------------------------------------------------
  function selectElement(elKey, path, subcategoryPath){
    currentPath = path;
    currentElementKey = elKey;
    renderBreadcrumb();
    const el = D.elements[elKey];
    const list = document.getElementById('objectList');
    list.innerHTML = '';

    const header = document.createElement('div');
    header.className = 'obj-header';
    header.innerHTML = `<div><h2>${esc(el.name)}</h2>
        <p>${esc((el.description||'').slice(0,220))}${(el.description||'').length>220?'…':''}</p></div>`;
    const addBtn = document.createElement('button');
    addBtn.className = 'btn btn-primary';
    addBtn.textContent = '+ Add New';
    addBtn.onclick = () => openDialog(elKey, null);
    header.appendChild(addBtn);
    list.appendChild(header);

    if(subcategoryPath){
      const subNode = nodeAtPath(subcategoryPath);
      if(subNode){
        const subEls = Object.keys(subNode.__elements__).sort();
        const subCats = Object.keys(subNode.__categories__).sort();
        if(subEls.length || subCats.length){
          const relWrap = document.createElement('div');
          relWrap.style.cssText = 'margin-bottom:18px;';
          relWrap.innerHTML = `<div style="font-size:11px;color:var(--text-dim);margin-bottom:8px;font-weight:600;">RELATED SUB-ELEMENTS</div>`;
          const chipWrap = document.createElement('div');
          chipWrap.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;';
          subEls.forEach(se => {
            const seKey = subNode.__elements__[se];
            const chip = document.createElement('button');
            chip.className = 'btn btn-secondary btn-sm';
            chip.textContent = se;
            chip.onclick = () => selectElement(seKey, subcategoryPath, subNode.__categories__[se] ? subcategoryPath.concat(se) : null);
            chipWrap.appendChild(chip);
          });
          subCats.forEach(sc => {
            const chip = document.createElement('button');
            chip.className = 'btn btn-secondary btn-sm';
            chip.textContent = sc + ' \u25b8';
            chip.onclick = () => selectCategory(subcategoryPath.concat(sc));
            chipWrap.appendChild(chip);
          });
          relWrap.appendChild(chipWrap);
          list.appendChild(relWrap);
        }
      }
    }

    const insts = store[elKey] || [];
    if(!insts.length){
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.innerHTML = `No ${esc(el.name)} instances configured yet.<br><br>Click "+ Add New" above to create one.`;
      list.appendChild(empty);
      return;
    }

    const idKey = elementRequiredIdKey(el);
    const table = document.createElement('table');
    table.className = 'instance-table';
    table.innerHTML = `<thead><tr><th>${idKey ? esc(idKey) : 'Instance'}</th><th>Summary</th><th></th></tr></thead>`;
    const tbody = document.createElement('tbody');
    insts.forEach((inst, idx) => {
      const tr = document.createElement('tr');
      const summary = Object.entries(inst.data).slice(0,3).map(([k,v]) => `${k}=${v}`).join(', ');
      tr.innerHTML = `<td><b>${esc(inst.identifier || '(unnamed)')}</b></td><td>${esc(summary || '—')}</td>`;
      const actionsTd = document.createElement('td');
      actionsTd.innerHTML = `<div class="row-actions"></div>`;
      const editBtn = document.createElement('button');
      editBtn.textContent = 'Edit';
      editBtn.onclick = () => openDialog(elKey, idx);
      const delBtn = document.createElement('button');
      delBtn.className = 'del';
      delBtn.textContent = 'Delete';
      delBtn.onclick = () => {
        if(confirm(`Delete this ${el.name} instance (${inst.identifier})?`)){
          store[elKey].splice(idx, 1);
          persistStore();
          refreshNavCounts();
          selectElement(elKey, path);
        }
      };
      actionsTd.querySelector('.row-actions').appendChild(editBtn);
      actionsTd.querySelector('.row-actions').appendChild(delBtn);
      tr.appendChild(actionsTd);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    list.appendChild(table);
  }

  function elementRequiredIdKey(def){
    const p = def.parameters.find(p => /^(identifier|name)$/i.test(p.name));
    return p ? p.name : (def.parameters[0] ? def.parameters[0].name : null);
  }

  // ---------------------------------------------------------------------
  // Configuration dialog — auto-generated form from real parameter data
  // ---------------------------------------------------------------------
  let dialogState = null; // {elKey, editIndex, data}

  function inferFieldType(param){
    const v = (param.values || '').trim();
    if(!v) return 'text';
    if(/min:\s*[\d.]+/i.test(v) || /max:\s*[\d.]+/i.test(v)) return 'number';
    const parts = v.split('|').map(s=>s.trim()).filter(Boolean);
    if(parts.length >= 2 && parts.length <= 10 && parts.every(p => p.length <= 24 && !/\s{2,}/.test(p))){
      return 'select';
    }
    return 'text';
  }

  function openDialog(elKey, editIndex){
    const el = D.elements[elKey];
    const existing = editIndex != null ? store[elKey][editIndex] : null;
    dialogState = { elKey, editIndex, data: existing ? Object.assign({}, existing.data) : {} };

    document.getElementById('dialogTitle').textContent = (editIndex != null ? 'Edit ' : 'Add New ') + el.name;
    document.getElementById('dialogHint').textContent = `Path: ${el.path || elKey}`;

    renderDialogConfigTab();
    switchDialogTab('config');
    document.getElementById('dialogOverlay').style.display = 'flex';
  }
  function closeDialog(){
    document.getElementById('dialogOverlay').style.display = 'none';
    dialogState = null;
  }

  function renderDialogConfigTab(){
    const body = document.getElementById('dialogBody');
    body.innerHTML = '';
    const el = D.elements[dialogState.elKey];
    const idKey = elementRequiredIdKey(el);

    el.parameters.forEach(p => {
      const row = document.createElement('div');
      row.className = 'field-row';
      const isRequired = p.name === idKey;
      const label = document.createElement('label');
      label.innerHTML = esc(p.name) + (isRequired ? '<span class="req">*</span>' : '');
      row.appendChild(label);

      const type = inferFieldType(p);
      let input;
      if(type === 'select'){
        input = document.createElement('select');
        const blankOpt = document.createElement('option');
        blankOpt.value = ''; blankOpt.textContent = p.default ? `(default: ${p.default})` : '(choose a value)';
        input.appendChild(blankOpt);
        p.values.split('|').map(s=>s.trim()).filter(Boolean).forEach(opt => {
          const o = document.createElement('option');
          o.value = opt; o.textContent = opt;
          input.appendChild(o);
        });
      } else {
        input = document.createElement('input');
        input.type = type === 'number' ? 'number' : 'text';
        input.placeholder = p.default != null ? String(p.default) : '';
      }
      input.id = 'field_' + p.name;
      input.value = dialogState.data.hasOwnProperty(p.name) ? dialogState.data[p.name] : '';
      input.oninput = () => {
        if(input.value === '') delete dialogState.data[p.name];
        else dialogState.data[p.name] = input.value;
      };
      row.appendChild(input);

      const meta = document.createElement('div');
      meta.className = 'field-desc';
      let metaText = p.description || '';
      if(metaText.length > 200) metaText = metaText.slice(0,197) + '…';
      meta.textContent = metaText;
      row.appendChild(meta);

      if(p.default != null || p.values){
        const df = document.createElement('div');
        df.className = 'field-default';
        df.textContent = [p.default != null ? `Default: ${p.default}` : null, p.values ? `Valid values: ${p.values}` : null]
          .filter(Boolean).join('  ·  ');
        row.appendChild(df);
      }
      body.appendChild(row);
    });
  }

  function renderDialogAcliTab(){
    const body = document.getElementById('dialogBody');
    const el = D.elements[dialogState.elKey];
    const segs = (el.path || '').split('>').map(s=>s.trim()).filter(s => s && s !== 'configure terminal');
    const leaf = segs.length ? segs[segs.length-1] : el.name;
    const parentSegs = segs.slice(0, -1);

    const lines = ['ORACLE# configure terminal'];
    let ctx = 'configure';
    parentSegs.forEach(seg => { lines.push(`ORACLE(${ctx})# ${seg}`); ctx = seg; });
    lines.push(`ORACLE(${ctx})# ${leaf}`);
    ctx = leaf;
    Object.entries(dialogState.data).forEach(([k,v]) => {
      if(v !== '' && v != null) lines.push(`ORACLE(${ctx})# ${k} ${v}`);
    });
    lines.push(`ORACLE(${ctx})# done`);

    body.innerHTML = `<div class="acli-preview">${esc(lines.join('\n'))}</div>
      <div class="field-desc" style="margin-top:12px;">This is the exact ACLI command sequence that produces the same
      result as this form — type it into the ACLI Console (or paste it in) to get an identical configuration there.</div>`;
  }

  function switchDialogTab(tab){
    document.querySelectorAll('.dialog-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
    if(tab === 'config') renderDialogConfigTab();
    else renderDialogAcliTab();
  }

  function saveDialog(){
    const el = D.elements[dialogState.elKey];
    const idKey = elementRequiredIdKey(el);
    const idVal = idKey ? (dialogState.data[idKey] || `instance-${(store[dialogState.elKey]||[]).length+1}`) : `instance-${Date.now()}`;
    const savedElKey = dialogState.elKey;
    store[savedElKey] = store[savedElKey] || [];
    if(dialogState.editIndex != null){
      store[savedElKey][dialogState.editIndex] = { identifier: idVal, data: dialogState.data };
    } else {
      store[savedElKey].push({ identifier: idVal, data: dialogState.data });
    }
    persistStore();
    refreshNavCounts();
    closeDialog();
    selectElement(savedElKey, currentPath);
  }

  // ---------------------------------------------------------------------
  // Export / Import / Reset — identical schema to the ACLI simulator
  // ---------------------------------------------------------------------
  function exportConfigFile(){
    try{
      const payload = { meta: { device: DEVICE_NAME, exportedAt: new Date().toISOString(), source: 'gui-console' }, store };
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
      alert('Export failed in this browser: ' + e.message);
    }
  }
  function importConfigFromObject(payload){
    if(!payload || typeof payload !== 'object' || !payload.store){
      alert('That file is not a valid SBC lab config export.');
      return;
    }
    store = payload.store;
    persistStore();
    refreshNavCounts();
    if(currentElementKey) selectElement(currentElementKey, currentPath);
    else selectCategory(currentPath);
  }

  function wireToolbar(){
    document.getElementById('exportBtn').onclick = exportConfigFile;
    document.getElementById('importBtn').onclick = () => document.getElementById('importFile').click();
    document.getElementById('importFile').onchange = (ev) => {
      const file = ev.target.files[0];
      if(!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try{ importConfigFromObject(JSON.parse(reader.result)); }
        catch(e){ alert('Could not parse that file as JSON.'); }
      };
      reader.readAsText(file);
      ev.target.value = '';
    };
    document.getElementById('resetLabBtn').onclick = () => {
      if(confirm('Clear all saved lab configuration? This cannot be undone.')){
        store = {};
        persistStore();
        refreshNavCounts();
        if(currentElementKey) selectElement(currentElementKey, currentPath);
        else selectCategory(currentPath);
      }
    };
    document.getElementById('dialogClose').onclick = closeDialog;
    document.getElementById('dialogCancel').onclick = closeDialog;
    document.getElementById('dialogSave').onclick = saveDialog;
    document.getElementById('dialogOverlay').onclick = (ev) => { if(ev.target.id === 'dialogOverlay') closeDialog(); };
    document.querySelectorAll('.dialog-tab').forEach(t => t.onclick = () => switchDialogTab(t.dataset.tab));
    document.getElementById('menuBtn').onclick = () => document.getElementById('navTree').classList.toggle('open');
  }

  // ---------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------
  loadStore();
  document.getElementById('deviceLine').textContent =
    `${DEVICE_NAME}  ·  ${D.meta.subtitle}  ·  ${STORAGE_OK ? 'auto-save on' : 'auto-save unavailable (file:// — use Export/Import)'}`;
  buildNav();
  wireToolbar();
  selectCategory([]);
  window.__GUI_BOOTED__ = true;

})();
