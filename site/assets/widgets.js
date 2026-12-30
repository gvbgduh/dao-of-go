(() => {
  // Exact mirror of packages/shared/src/recommendations.ts MOVE_GRADE_THRESHOLDS
  const MOVE_GRADE_THRESHOLDS = {
    9: { optimal: 0.3, strong: 0.8, solid: 1.4, playable: 2.0, mistake: 4.0, bad: 8.0 },
    13: { optimal: 0.3, strong: 1.0, solid: 1.7, playable: 2.5, mistake: 5.5, bad: 10.5 },
    19: { optimal: 0.3, strong: 1.2, solid: 2.1, playable: 3.0, mistake: 6.5, bad: 13.0 },
  };

  const TIER_META = [
    { id: 'optimal', label: 'Optimal', quality: 'Good', colorName: 'Gold', swatchVar: '--grade-optimal', badgeCls: 'tier-optimal' },
    { id: 'strong', label: 'Strong', quality: 'Good', colorName: 'Purple', swatchVar: '--grade-strong', badgeCls: 'tier-strong' },
    { id: 'solid', label: 'Solid', quality: 'Inaccuracy', colorName: 'Blue', swatchVar: '--grade-solid', badgeCls: 'tier-solid' },
    { id: 'playable', label: 'Playable', quality: 'Inaccuracy', colorName: 'Green', swatchVar: '--grade-playable', badgeCls: 'tier-playable' },
    { id: 'mistake', label: 'Mistake', quality: 'Mistake', colorName: 'Grey', swatchVar: '--grade-mistake', badgeCls: 'tier-mistake' },
    { id: 'bad', label: 'Bad', quality: 'Blunder', colorName: 'Light Red', swatchVar: '--grade-bad', badgeCls: 'tier-bad' },
    { id: 'blunder', label: 'Severe Blunder', quality: 'Blunder', colorName: 'Dark Red', swatchVar: '--grade-blunder', badgeCls: 'tier-blunder' },
  ];

  function fmtThreshold(n) {
    return Number.isInteger(n) ? `${n}.0` : n.toFixed(1);
  }

  function formatRange(tierId, size) {
    const t = MOVE_GRADE_THRESHOLDS[size] || MOVE_GRADE_THRESHOLDS[9];
    switch (tierId) {
      case 'optimal': return `≤ ${fmtThreshold(t.optimal)} pts`;
      case 'strong': return `>${fmtThreshold(t.optimal)}–${fmtThreshold(t.strong)} pts`;
      case 'solid': return `>${fmtThreshold(t.strong)}–${fmtThreshold(t.solid)} pts`;
      case 'playable': return `>${fmtThreshold(t.solid)}–${fmtThreshold(t.playable)} pts`;
      case 'mistake': return `>${fmtThreshold(t.playable)}–${fmtThreshold(t.mistake)} pts`;
      case 'bad': return `>${fmtThreshold(t.mistake)}–${fmtThreshold(t.bad)} pts`;
      default: return `>${fmtThreshold(t.bad)} pts`;
    }
  }

  function classifyScoreDrop(loss, size, isSelfAtari) {
    const t = MOVE_GRADE_THRESHOLDS[size] || MOVE_GRADE_THRESHOLDS[9];
    const eps = 1e-6;
    if (size === 9 && isSelfAtari && loss > t.playable + eps && loss <= t.bad + eps) {
      return { id: 'blunder', forcedSelfAtari: true };
    }
    if (loss <= t.optimal + eps) return { id: 'optimal', forcedSelfAtari: false };
    if (loss <= t.strong + eps) return { id: 'strong', forcedSelfAtari: false };
    if (loss <= t.solid + eps) return { id: 'solid', forcedSelfAtari: false };
    if (loss <= t.playable + eps) return { id: 'playable', forcedSelfAtari: false };
    if (loss <= t.mistake + eps) return { id: 'mistake', forcedSelfAtari: false };
    if (loss <= t.bad + eps) return { id: 'bad', forcedSelfAtari: false };
    return { id: 'blunder', forcedSelfAtari: false };
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function initGradeExplorer(container) {
    let size = 9;
    let loss = 1.1;
    let selfAtari = false;

    const sizeGroup = el('div', 'segmented-group');
    sizeGroup.setAttribute('role', 'radiogroup');
    sizeGroup.setAttribute('aria-label', 'Board size for grade thresholds');

    const sizes = [9, 13, 19];
    const sizeButtons = sizes.map((s, idx) => {
      const b = el('button', 'btn btn-pill', `${s}×${s}`);
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.addEventListener('click', () => {
        size = s;
        if (size !== 9) selfAtari = false;
        render();
      });
      b.addEventListener('keydown', (ev) => {
        if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowDown' && ev.key !== 'ArrowLeft' && ev.key !== 'ArrowUp') return;
        ev.preventDefault();
        const delta = (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') ? 1 : -1;
        const nextIdx = (idx + delta + sizes.length) % sizes.length;
        size = sizes[nextIdx];
        if (size !== 9) selfAtari = false;
        render();
        sizeButtons[nextIdx].btn.focus();
      });
      sizeGroup.appendChild(b);
      return { size: s, btn: b };
    });

    const sliderWrap = el('label', 'control-field');
    const sliderLabel = el('span', 'control-label', 'Estimated score loss: 1.1 pts');
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '0';
    slider.max = '15';
    slider.step = '0.1';
    slider.value = String(loss);
    slider.setAttribute('aria-label', 'Estimated score loss in points');
    slider.addEventListener('input', () => {
      loss = Number(slider.value);
      render();
    });
    sliderWrap.append(sliderLabel, slider);

    const selfAtariWrap = el('label', 'control-check');
    const selfAtariCheck = document.createElement('input');
    selfAtariCheck.type = 'checkbox';
    selfAtariCheck.addEventListener('change', () => {
      selfAtari = selfAtariCheck.checked;
      render();
    });
    const selfAtariText = el('span', '', 'Self-atari move (9×9 penalty when > 2.0 pts)');
    selfAtariWrap.append(selfAtariCheck, selfAtariText);

    const controlsRow = el('div', 'widget-controls');
    controlsRow.append(sizeGroup, sliderWrap, selfAtariWrap);

    const readout = el('div', 'grade-result');
    readout.setAttribute('aria-live', 'polite');

    const tierList = el('div', 'tier-swatch-list');
    const platinumNote = el(
      'p',
      'widget-footnote',
      'Platinum Brilliant (✦) sits outside the 7 score-drop bands: awarded only under KataGo + Human-SL for a non-pass verified top move (≤0.5 pts score loss, ≥40 root visits with top/runner-up visit floors, low Human-SL prior, decisive lead over the runner-up, and contested winrate [0.04, 0.96]).',
    );

    container.replaceChildren(controlsRow, readout, tierList, platinumNote);

    function render() {
      sizeButtons.forEach(({ size: s, btn }) => {
        const checked = s === size;
        btn.setAttribute('aria-checked', String(checked));
        btn.setAttribute('tabindex', checked ? '0' : '-1');
        btn.classList.toggle('is-selected', checked);
      });
      sliderLabel.textContent = `Estimated score loss: ${loss.toFixed(1)} pts`;
      selfAtariCheck.disabled = size !== 9;
      selfAtariCheck.checked = size === 9 && selfAtari;
      selfAtariWrap.classList.toggle('is-disabled', size !== 9);

      const res = classifyScoreDrop(loss, size, size === 9 && selfAtari);
      const meta = TIER_META.find((m) => m.id === res.id) || TIER_META[0];

      readout.replaceChildren();
      const badge = el('span', `tier-pill ${meta.badgeCls}`, `${meta.colorName} · ${meta.label}`);
      const rangeSummary = res.forcedSelfAtari
        ? `${size}×${size} forced self-atari escalation (>2.0 pts, ≤8.0 pts)`
        : `${size}×${size} cutoff: ${formatRange(meta.id, size)}`;
      const desc = el(
        'span',
        'grade-summary',
        `${rangeSummary} · Chat assessment: ${meta.quality}`,
      );
      readout.append(badge, desc);

      tierList.replaceChildren();
      for (const tier of TIER_META) {
        const card = el('div', `tier-row${tier.id === meta.id ? ' is-active' : ''}`);
        const dot = el('span', 'tier-dot');
        dot.style.background = `var(${tier.swatchVar})`;
        const name = el('strong', '', `${tier.colorName} · ${tier.label}`);
        const range = el('span', 'tier-range', formatRange(tier.id, size));
        card.append(dot, name, range);
        tierList.appendChild(card);
      }
    }

    render();
  }

  function initSettingsMatrix(container) {
    let mode = 'ai'; // 'ai' | 'human_local'
    let opponentRank = '18k';
    let recLevel = 'superhuman';
    let recOverlay = true;
    let freq = 'on_demand';
    let remarkStyle = 'short_subtext';
    let hasNote = false;

    const controls = el('div', 'widget-controls');

    function makeSelect(labelText, options, getVal, setVal) {
      const wrap = el('label', 'control-field');
      wrap.appendChild(el('span', 'control-label', labelText));
      const sel = document.createElement('select');
      for (const opt of options) {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        sel.appendChild(o);
      }
      sel.value = getVal();
      sel.addEventListener('change', () => {
        setVal(sel.value);
        render();
      });
      wrap.appendChild(sel);
      return { wrap, sel };
    }

    const modeSel = makeSelect('Match Mode', [
      { value: 'ai', label: 'Guided Tutor / Duel (vs. AI)' },
      { value: 'human_local', label: 'Pass & Play (Local 2P)' },
    ], () => mode, (v) => { mode = v; });

    const oppSel = makeSelect('Rank Override (AI Rank)', [
      { value: '18k', label: '18k (Gentle / Beginner)' },
      { value: '10k', label: '10k (Default Mentor)' },
      { value: '5k', label: '5k (SDK Sparring)' },
      { value: '3d', label: '3d (Dan Challenge)' },
    ], () => opponentRank, (v) => { opponentRank = v; });

    const recSel = makeSelect('Recommendation Level', [
      { value: 'superhuman', label: 'Superhuman (Default)' },
      { value: '18k', label: '18k (Human-SL)' },
      { value: '10k', label: '10k (Human-SL)' },
      { value: '5k', label: '5k (Human-SL)' },
      { value: '9d', label: '9d (Human-SL)' },
    ], () => recLevel, (v) => { recLevel = v; });

    const freqSel = makeSelect('Coaching / Referee Frequency', [
      { value: 'active', label: 'Active' },
      { value: 'mistakes_only', label: 'Mistakes only' },
      { value: 'on_demand', label: 'On demand' },
      { value: 'off', label: 'Off' },
    ], () => freq, (v) => { freq = v; });

    const styleSel = makeSelect('Remark Style', [
      { value: 'standard', label: 'Standard — full replies' },
      { value: 'short_subtext', label: 'Short & Witty — subtext' },
    ], () => remarkStyle, (v) => { remarkStyle = v; });

    const recCheckWrap = el('label', 'control-check');
    const recCheck = document.createElement('input');
    recCheck.type = 'checkbox';
    recCheck.checked = recOverlay;
    recCheck.addEventListener('change', () => {
      recOverlay = recCheck.checked;
      render();
    });
    recCheckWrap.append(recCheck, el('span', '', 'Board Recommend ON'));

    const noteCheckWrap = el('label', 'control-check');
    const noteCheck = document.createElement('input');
    noteCheck.type = 'checkbox';
    noteCheck.checked = hasNote;
    noteCheck.addEventListener('change', () => {
      hasNote = noteCheck.checked;
      render();
    });
    noteCheckWrap.append(noteCheck, el('span', '', 'Player attached a note to Place'));

    controls.append(
      modeSel.wrap,
      oppSel.wrap,
      recSel.wrap,
      freqSel.wrap,
      styleSel.wrap,
      recCheckWrap,
      noteCheckWrap,
    );

    const output = el('div', 'matrix-grid');
    output.setAttribute('aria-live', 'polite');
    container.replaceChildren(controls, output);

    function addCard(title, value, note, toneClass) {
      const card = el('article', 'glass-card matrix-card');
      card.append(
        el('small', 'matrix-eyebrow', title),
        el('strong', `matrix-value ${toneClass || ''}`, value),
        el('p', 'matrix-note', note),
      );
      output.appendChild(card);
    }

    function render() {
      oppSel.sel.disabled = mode === 'human_local';
      oppSel.wrap.classList.toggle('is-disabled', mode === 'human_local');
      output.replaceChildren();

      addCard(
        '1. Move Selection',
        mode === 'human_local' ? 'Human vs. Human (No AI Move)' : `AI plays at ${opponentRank} Human-SL`,
        mode === 'human_local'
          ? 'Alternates Black and White human stones cleanly (aiMoveGtp: null).'
          : 'Requires KataGo + Human-SL; stays independent of Recommendation Level and persists across persona switches.',
        'is-accent',
      );

      addCard(
        '2. Board Hints & Ask Disclosure',
        recOverlay
          ? (recLevel === 'superhuman' ? 'Superhuman Rings' : `${recLevel} Human-SL Rings (requires Human-SL)`)
          : 'Unassisted Mode (Rings OFF)',
        recOverlay
          ? 'Displayed rings and Enriched Analysis Why/Compare match this profile (Human-SL profiles require KataGo + Human-SL).'
          : 'Unplayed empty-point recommendations and raw continuations stay hidden in active Ask until scoring/finish (player-supplied & occupied coords stay discussable).',
        recOverlay ? 'is-emerald' : 'is-amber',
      );

      addCard(
        '3. Objective Move Assessment',
        mode === 'human_local' ? 'Match Rank Assessment' : `Anchored to ${opponentRank} Match`,
        'Changing Recommendation Level never shifts whether a move is graded Optimal, Mistake, or Blunder.',
        'is-accent',
      );

      let autoCall = '';
      let autoNote = '';
      let autoCls = 'is-emerald';
      if (freq === 'off') {
        autoCall = 'Zero LLM Calls (Instant Stone)';
        autoCls = 'is-amber';
        autoNote = hasNote
          ? 'Your attached note is still saved in the timeline; moves never wait on the LLM. Explicit Ask/Review/Hint remain gated by mode, phase, move history, and active-request lock.'
          : 'Automatic turn calls stop. Explicit Ask, Hint/Elder, Ask Why, Coaching Tip, and Review Game remain governed by mode, phase, move history, and request lock.';
      } else if (mode === 'human_local') {
        if (hasNote) {
          autoCall = 'Referee Replies to Note';
          autoNote = 'In 2P Local, attaching a note triggers referee commentary under Active, Mistakes only, or On demand.';
        } else if (freq === 'active') {
          autoCall = 'Referee Comments Every Move';
          autoNote = 'Automatic ringside commentary on each human turn.';
        } else if (freq === 'mistakes_only') {
          autoCall = 'Referee Silent Unless Mistake/Event';
          autoNote = 'In 2P Local, speaks only on inaccuracies/blunders, Brilliant moves, self-atari, ko captures, captures of ≥4 stones, or player notes.';
        } else {
          autoCall = 'Silent (Zero Turn LLM Calls)';
          autoCls = 'is-amber';
          autoNote = 'In 2P Local, On demand stays silent on normal moves and blunders unless a note is attached.';
        }
      } else {
        if (freq === 'on_demand') {
          autoCall = 'Opponent Banter Only (No Coaching)';
          autoNote = 'Opponent reacts in character each turn without unsolicited coaching tips.';
        } else if (freq === 'mistakes_only') {
          autoCall = hasNote ? 'Turn Narration + Coaching on Note/Mistake' : 'Turn Narration Always + Coaching on Mistakes';
          autoNote = 'Against AI, routine turns still generate opponent narration/banter while unsolicited coaching tips focus on mistakes and turning points.';
        } else {
          autoCall = 'Full Mentor/Opponent Reply';
          autoNote = 'Responds with coaching and banter after every move.';
        }
      }
      addCard('4. Automatic Turn Commentary', autoCall, autoNote, autoCls);

      addCard(
        '5. Orthogonal Remark Style',
        remarkStyle === 'short_subtext' ? 'Short & Witty' : 'Standard',
        remarkStyle === 'short_subtext'
          ? '1–2 crisp turn sentences (2–4 concise Ask sentences) — honored even when automatic commentary is Off.'
          : 'Full in-character replies weaving tactical reasoning and tone together.',
        'is-accent',
      );
    }

    render();
  }

  function initStudySimulator(container) {
    let enriched = true;
    let recommendOn = true;
    let ghostState = 'differs'; // 'none' | 'differs' | 'matches' | 'pass'
    let askingLock = false;
    let selectedAction = 'why_rec';

    const controls = el('div', 'widget-controls');

    const enrichedWrap = el('label', 'control-check');
    const enrichedCheck = document.createElement('input');
    enrichedCheck.type = 'checkbox';
    enrichedCheck.checked = enriched;
    enrichedCheck.addEventListener('change', () => {
      enriched = enrichedCheck.checked;
      render();
    });
    enrichedWrap.append(enrichedCheck, el('span', '', 'Enriched Analysis ON'));

    const recWrap = el('label', 'control-check');
    const recCheck = document.createElement('input');
    recCheck.type = 'checkbox';
    recCheck.checked = recommendOn;
    recCheck.addEventListener('change', () => {
      recommendOn = recCheck.checked;
      render();
    });
    recWrap.append(recCheck, el('span', '', 'Recommend ON'));

    const ghostField = el('label', 'control-field');
    ghostField.appendChild(el('span', 'control-label', 'Board Selection'));
    const ghostSel = document.createElement('select');
    [
      { value: 'differs', label: 'Ghost stone G2 (differs from top rec E7)' },
      { value: 'matches', label: 'Ghost stone E7 (matches top rec E7)' },
      { value: 'none', label: 'No ghost stone selected (top rec E7)' },
      { value: 'pass', label: 'Settled board (Pass ★ recommended)' },
    ].forEach((opt) => {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      ghostSel.appendChild(o);
    });
    ghostSel.value = ghostState;
    ghostSel.addEventListener('change', () => {
      ghostState = ghostSel.value;
      render();
    });
    ghostField.appendChild(ghostSel);

    const askBtn = el('button', 'btn btn-secondary', 'Simulate In-Flight Ask Lock');
    askBtn.type = 'button';
    askBtn.addEventListener('click', () => {
      if (askingLock) return;
      askingLock = true;
      render();
      window.setTimeout(() => {
        askingLock = false;
        render();
      }, 1800);
    });

    controls.append(enrichedWrap, recWrap, ghostField, askBtn);

    const simLayout = el('div', 'sim-layout');
    const menuPanel = el('div', 'glass-card sim-menu');
    const menuHeading = el('strong', 'sim-heading', 'More ▾ Menu Preview (Live Guided Tutor / 2P)');
    const lockBanner = el('div', 'lock-banner', 'Answering… Recommend unlocks shortly');
    lockBanner.hidden = true;
    const btnList = el('div', 'sim-btn-list');
    menuPanel.append(menuHeading, lockBanner, btnList);

    const responsePanel = el('div', 'glass-card sim-response');
    responsePanel.setAttribute('aria-live', 'polite');
    simLayout.append(menuPanel, responsePanel);
    container.replaceChildren(controls, simLayout);

    function getActions() {
      const actions = [];
      if (recommendOn) {
        if (ghostState === 'pass') {
          actions.push({
            id: 'why_pass',
            label: 'Why pass now?',
            title: 'PASS is top-recommended and no legal ghost stone is selected',
            body: 'Both boundaries are sealed and no remaining intersection shifts Chinese Area points. Click Pass when ready; once the opponent passes too (plus White’s final pass under AGA), scoring opens cleanly.',
            meta: enriched
              ? 'Broker ON · Deterministic pass-readiness check · No ghost stone selected'
              : 'Broker OFF · Standard turn snapshot · Recommend ON',
          });
        } else if (ghostState === 'matches') {
          actions.push({
            id: 'explain_rec',
            label: 'Explain E7',
            title: enriched
              ? 'Enriched broker contrasts E7 against an intuitive kyu alternative'
              : 'Standard grounded mentor explains displayed recommendation E7',
            body: enriched
              ? 'E7 reinforces your cutting stones around E8 immediately. If Black instead switches away to G2, White can split at E7 and capture the top group in atari.'
              : 'E7 reinforces your cutting stones around E8 directly on the snapshot’s main line.',
            meta: enriched
              ? 'Broker ON (explainRecommendation) · Matched snapshot lead · Ghost E7 preserved'
              : 'Broker OFF (Standard Ask grounding) · Ghost E7 preserved',
          });
        } else if (ghostState === 'differs') {
          actions.push({
            id: 'compare_ghost',
            label: 'Compare G2 vs E7',
            title: 'Ghost stone G2 remains on the board after you read the reply',
            body: enriched
              ? 'Taking G2 grabs roughly 4 points in the corner, but leaves White E7 open to sever E8. Protecting at E7 keeps your whole group connected and costs nothing in tempo.'
              : 'Compares G2 against E7 using the current turn snapshot without running extra KataGo broker probes.',
            meta: enriched
              ? 'Broker ON (compareAlternatives) · Bounded KataGo probes · Ghost G2 preserved'
              : 'Broker OFF (Standard Ask grounding) · Ghost G2 preserved',
          });
        } else {
          actions.push({
            id: 'why_rec',
            label: 'Why E7?',
            title: 'Explains top recommendation E7 against a plausible human alternative',
            body: enriched
              ? 'E7 repairs the cutting defect while threatening a counter-atari on White F8. Ignoring this seam invites a split through the center.'
              : 'E7 connects the group and stabilizes the center based on the existing turn snapshot.',
            meta: enriched
              ? 'Broker ON (explainRecommendation) · Bounded KataGo PV attached'
              : 'Broker OFF (Standard Ask grounding)',
          });
        }
      }
      actions.push({
        id: 'why_ai',
        label: 'Why did you play F8?',
        title: enriched
          ? 'Retrospective MoveIntentBrief from played shortlist + ownership shifts'
          : 'Standard retrospective answer without broker MoveIntentBrief enrichment',
        body: 'F8 pressed directly against your upper stone to test whether you would defend the cut or chase side points elsewhere.',
        meta: enriched
          ? (recommendOn ? 'Broker ON (explainPlayedMove) · Shortlist + ownership evidence' : 'Broker ON · Unassisted filter strips unplayed hints')
          : 'Broker OFF · Standard turn-history context',
      });
      actions.push({
        id: 'ask_why',
        label: 'Ask Why (Move 5 · E8)',
        title: 'Evaluates your previous turn assessment',
        body: recommendOn
          ? 'Your earlier E8 push extended pressure cleanly, though E7 is now needed to keep the connection airtight.'
          : 'Your earlier move built good forward shape, but left an adjacent cutting seam exposed that still deserves attention.',
        meta: recommendOn
          ? 'Assisted Ask · Recommendations visible'
          : 'Unassisted Guard ON · Unplayed empty coords masked (occupied/user coords allowed)',
      });
      actions.push({
        id: 'review_game',
        label: 'Review Game',
        title: recommendOn ? 'Mid-game structured coordinate review' : 'Mid-game conceptual recap (until scoring/finish)',
        body: recommendOn
          ? 'Focus first on connecting at E7 before opening new territorial fronts in the lower right corner.'
          : 'Prioritize group connection and liberty safety on the upper edge before expanding toward empty corners.',
        meta: recommendOn
          ? 'Assisted Review · Coordinates allowed'
          : 'Unassisted Review · Conceptual until scoring or game finish',
      });
      return actions;
    }

    const buttonById = new Map();

    function render() {
      recCheck.disabled = askingLock;
      recCheck.checked = recommendOn;
      recWrap.classList.toggle('is-disabled', askingLock);
      lockBanner.hidden = !askingLock;

      const actions = getActions();
      if (!actions.some((a) => a.id === selectedAction)) {
        selectedAction = actions[0].id;
      }

      const activeIds = new Set(actions.map((a) => a.id));
      for (const act of actions) {
        let btn = buttonById.get(act.id);
        if (!btn) {
          btn = el('button', 'btn sim-item', act.label);
          btn.type = 'button';
          btn.addEventListener('click', () => {
            selectedAction = act.id;
            render();
          });
          buttonById.set(act.id, btn);
        }
        btn.hidden = false;
        btn.textContent = act.label;
        const selected = act.id === selectedAction;
        btn.classList.toggle('is-selected', selected);
        btn.setAttribute('aria-pressed', String(selected));
        if (btn.parentElement !== btnList) {
          btnList.appendChild(btn);
        }
      }
      for (const [id, btn] of buttonById.entries()) {
        if (!activeIds.has(id)) btn.hidden = true;
      }

      const active = actions.find((a) => a.id === selectedAction) || actions[0];
      responsePanel.replaceChildren(
        el('span', 'sim-meta', active.meta),
        el('strong', 'sim-reply-title', active.title),
        el('p', 'sim-reply-body', active.body),
      );
    }

    render();
  }

  function initWalkthroughs() {
    document.querySelectorAll('[data-widget="walkthrough"]').forEach((root) => {
      const steps = Array.from(root.querySelectorAll('[data-step]'));
      if (steps.length === 0) return;

      let idx = 0;
      const pillBar = el('div', 'step-pills');
      pillBar.setAttribute('role', 'tablist');
      const pills = steps.map((stepEl, i) => {
        const title = stepEl.getAttribute('data-step-title') || `Step ${i + 1}`;
        const pill = el('button', 'btn btn-pill step-pill', `${i + 1}. ${title}`);
        pill.type = 'button';
        pill.setAttribute('role', 'tab');
        pill.addEventListener('click', () => {
          idx = i;
          render();
        });
        pill.addEventListener('keydown', (ev) => {
          if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowDown' && ev.key !== 'ArrowLeft' && ev.key !== 'ArrowUp') return;
          ev.preventDefault();
          const delta = (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') ? 1 : -1;
          idx = (i + delta + steps.length) % steps.length;
          render();
          pills[idx].focus();
        });
        pillBar.appendChild(pill);
        return pill;
      });

      const status = el('span', 'step-counter');
      status.setAttribute('aria-live', 'polite');
      const prevBtn = el('button', 'btn btn-secondary', '← Previous');
      prevBtn.type = 'button';
      const nextBtn = el('button', 'btn btn-primary', 'Next →');
      nextBtn.type = 'button';
      const resetBtn = el('button', 'btn btn-secondary', 'Reset');
      resetBtn.type = 'button';

      prevBtn.addEventListener('click', () => {
        if (idx > 0) {
          idx -= 1;
          render();
        }
      });
      nextBtn.addEventListener('click', () => {
        if (idx < steps.length - 1) {
          idx += 1;
          render();
        }
      });
      resetBtn.addEventListener('click', () => {
        idx = 0;
        render();
      });

      const controls = el('div', 'step-controls');
      controls.append(prevBtn, nextBtn, resetBtn, status);

      root.insertBefore(pillBar, steps[0]);
      root.appendChild(controls);

      function render() {
        steps.forEach((stepEl, i) => {
          stepEl.hidden = i !== idx;
        });
        pills.forEach((pill, i) => {
          const active = i === idx;
          pill.classList.toggle('is-active', active);
          pill.setAttribute('aria-selected', String(active));
          pill.setAttribute('tabindex', active ? '0' : '-1');
        });
        prevBtn.disabled = idx === 0;
        nextBtn.disabled = idx === steps.length - 1;
        status.textContent = `Step ${idx + 1} of ${steps.length}`;
      }

      render();
    });
  }

  function init() {
    document.querySelectorAll('[data-widget="grade-explorer"]').forEach(initGradeExplorer);
    document.querySelectorAll('[data-widget="settings-matrix"]').forEach(initSettingsMatrix);
    document.querySelectorAll('[data-widget="study-simulator"]').forEach(initStudySimulator);
    initWalkthroughs();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
