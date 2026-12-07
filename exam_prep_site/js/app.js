(() => {
  'use strict';

  const STORAGE_KEY = 'wdc_17300_black_v1';
  const CIRCLED = ['①', '②', '③', '④'];
  const QUESTIONS = window.THEORY_QUESTIONS || [];
  const CATEGORIES = window.THEORY_CATEGORIES || [];
  const Q_MAP = new Map(QUESTIONS.map((q) => [q.id, q]));

  const DEFAULT_STATE = {
    settings: {
      examDate: '2027-02-01',
      targetScore: 90,
      autoNext: false,
      shuffleOptions: false,
      removeMistakeOnCorrect: true,
      fontLg: false,
    },
    stats: {},       // { [id]: { attempts, correct, wrong, lastResult } }
    mistakes: {},    // { [id]: { count, updatedAt } }
    bookmarks: [],   // [id]
    mockHistory: [], // [{ date, total, correct, score, durationSec, strategy, cats }]
    savedPractice: null,
    savedMock: null,
  };

  let state = loadState();
  let currentTab = 'dashboard';

  // Practice UI Filter state
  const pf = {
    cat: 'all',
    status: 'all',
    mode: 'quiz',
    order: 'seq',
    limit: 20,
    keyword: '',
  };

  // Active sessions
  let practiceSession = null;
  let mockSession = null;
  let mockTimerId = null;

  // Mistakes & Bank view state
  let mistakeSub = 'wrong';
  let bankSub = 'search';
  let bankShowAns = true;
  let bankVisibleLimit = 40;

  // ==================== Storage ====================
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredCloneFallback(DEFAULT_STATE);
      const parsed = JSON.parse(raw);
      return {
        ...structuredCloneFallback(DEFAULT_STATE),
        ...parsed,
        settings: { ...DEFAULT_STATE.settings, ...(parsed.settings || {}) },
        stats: parsed.stats || {},
        mistakes: parsed.mistakes || {},
        bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [],
        mockHistory: Array.isArray(parsed.mockHistory) ? parsed.mockHistory : [],
      };
    } catch {
      return structuredCloneFallback(DEFAULT_STATE);
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }

  function structuredCloneFallback(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  // ==================== Helpers ====================
  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function shuffleArray(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), 2200);
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function daysUntilExam() {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const [y, m, d] = (state.settings.examDate || '2027-02-01').split('-').map(Number);
    const target = new Date(y, (m || 2) - 1, d || 1);
    const diff = Math.ceil((target - today) / 86400000);
    return Math.max(0, diff);
  }

  function applySettingsToDom() {
    document.body.classList.toggle('font-lg', !!state.settings.fontLg);
  }

  function updateMistakeBadges() {
    const n = Object.keys(state.mistakes).length;
    $('nav-mistake-badge-desk').textContent = n;
    $('mt-wrong-count').textContent = n;
    $('mt-bm-count').textContent = state.bookmarks.length;
    $('qa-mistake-count').textContent = `${n} 題`;
    const dot = $('bnav-mistake-dot');
    if (dot) dot.style.display = n > 0 ? 'block' : 'none';
  }

  // ==================== Navigation ====================
  function switchTab(tab) {
    currentTab = tab;
    document.querySelectorAll('.view').forEach((v) => {
      v.classList.toggle('active', v.id === `view-${tab}`);
    });
    document.querySelectorAll('.nav-item, .bnav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });

    if (tab === 'dashboard') renderDashboard();
    if (tab === 'practice') renderPracticeSetupCounts();
    if (tab === 'mock') renderMockLobby();
    if (tab === 'mistakes') renderMistakesView();
    if (tab === 'bank') renderBankView();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  // ==================== Dashboard ====================
  function renderDashboard() {
    const days = daysUntilExam();
    $('dash-days-left').textContent = days;
    $('dash-exam-date-label').textContent = `目標考試日：${state.settings.examDate}`;
    $('topbar-countdown').textContent = `距考 ${days} 天 · 目標 ${state.settings.targetScore} 分`;

    const totalQ = QUESTIONS.length;
    let practiced = 0;
    let mastered = 0;
    let totalAttempts = 0;
    let totalCorrect = 0;

    for (const q of QUESTIONS) {
      const st = state.stats[q.id];
      if (st && st.attempts > 0) {
        practiced++;
        totalAttempts += st.attempts;
        totalCorrect += st.correct;
        if (st.lastResult === 'ok') mastered++;
      }
    }

    const mistakeCount = Object.keys(state.mistakes).length;
    const acc = totalAttempts > 0 ? Math.round((totalCorrect / totalAttempts) * 100) : 0;

    // Estimate readiness score (0-100)
    let estScore = null;
    if (state.mockHistory.length > 0) {
      const recent = state.mockHistory.slice(0, 3);
      const avgMock = recent.reduce((s, r) => s + r.score, 0) / recent.length;
      estScore = Math.round(avgMock * 10) / 10;
    } else if (practiced >= 15) {
      estScore = Math.round((totalCorrect / totalAttempts) * 100);
    }

    const scoreEl = $('dash-est-score');
    const gapEl = $('dash-goal-gap');
    const fillEl = $('dash-goal-fill');

    if (estScore === null) {
      scoreEl.innerHTML = `--<small>分</small>`;
      gapEl.textContent = `完成 15 題或 1 次模考即可估算`;
      fillEl.style.width = `${Math.round((practiced / totalQ) * 100)}%`;
      fillEl.className = 'goal-fill';
    } else {
      scoreEl.innerHTML = `${estScore}<small>分</small>`;
      const target = state.settings.targetScore;
      const diff = (target - estScore).toFixed(1).replace(/\.0$/, '');
      if (estScore >= target) {
        gapEl.textContent = `已達 ${target} 分目標，持續保持手感`;
        fillEl.className = 'goal-fill target';
      } else if (estScore >= 60) {
        gapEl.textContent = `已達及格線，距 ${target} 分還差 ${diff} 分`;
        fillEl.className = 'goal-fill pass';
      } else {
        gapEl.textContent = `距 60 及格還差 ${(60 - estScore).toFixed(1).replace(/\.0$/, '')} 分`;
        fillEl.className = 'goal-fill';
      }
      fillEl.style.width = `${Math.min(100, Math.max(2, estScore))}%`;
    }

    // Daily pace
    const remaining = Math.max(0, totalQ - practiced);
    const dailyRec = days > 0 ? Math.max(10, Math.ceil((remaining + mistakeCount) / days)) : 30;
    $('dash-daily-pace').textContent =
      remaining === 0
        ? `600 題已全數看過！建議每日刷 1 回模擬考`
        : `尚餘 ${remaining} 題未練 · 建議每天 ${dailyRec} 題`;

    // KPIs
    $('dash-kpis').innerHTML = `
      <div class="kpi-cell"><div class="kpi-val">${practiced}/${totalQ}</div><div class="kpi-lbl">已練題數</div></div>
      <div class="kpi-cell"><div class="kpi-val">${mastered}</div><div class="kpi-lbl">最近答對</div></div>
      <div class="kpi-cell"><div class="kpi-val">${totalAttempts ? acc + '%' : '--'}</div><div class="kpi-lbl">累計正確率</div></div>
      <div class="kpi-cell"><div class="kpi-val">${mistakeCount}</div><div class="kpi-lbl">待消滅錯題</div></div>
    `;

    // 4 Categories
    const catHtml = CATEGORIES.map((cat) => {
      const items = QUESTIONS.filter((q) => q.cat === cat.id);
      let cPracticed = 0;
      let cOk = 0;
      let cBad = 0;
      for (const q of items) {
        const st = state.stats[q.id];
        if (st && st.attempts > 0) {
          cPracticed++;
          if (st.lastResult === 'ok') cOk++;
          else cBad++;
        }
      }
      const okPct = Math.round((cOk / items.length) * 100);
      const badPct = Math.round((cBad / items.length) * 100);
      return `
        <button class="cat-card" type="button" data-cat-jump="${cat.id}">
          <div class="cat-top">
            <span class="cat-name">${escapeHtml(cat.name)}</span>
            <span class="cat-stat">${cOk}/${items.length} 題熟練 (${okPct}%)</span>
          </div>
          <div class="cat-bar-bg">
            <div class="cat-bar-ok" style="width:${okPct}%"></div>
            <div class="cat-bar-bad" style="width:${badPct}%"></div>
          </div>
          <div class="muted" style="font-size:0.75rem;">已練 ${cPracticed} 題 · 待複習錯題 ${cBad} 題 · 點擊專攻此單元 →</div>
        </button>
      `;
    }).join('');
    $('dash-cat-list').innerHTML = catHtml;

    document.querySelectorAll('[data-cat-jump]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const catId = btn.getAttribute('data-cat-jump');
        setPracticeFilter('cat', catId);
        setPracticeFilter('status', 'all');
        setPracticeFilter('mode', 'quiz');
        setPracticeFilter('limit', '20');
        switchTab('practice');
        startPracticeSession();
      });
    });

    // Mock history
    const histEl = $('dash-mock-history');
    if (state.mockHistory.length === 0) {
      $('dash-mock-summary').textContent = '尚無紀錄';
      histEl.innerHTML = `<div class="muted" style="text-align:center;padding:12px 0;">完成第一次模擬考後，這裡會顯示分數趨勢與與 90 分目標的距離。</div>`;
    } else {
      const best = Math.max(...state.mockHistory.map((h) => h.score));
      $('dash-mock-summary').textContent = `共 ${state.mockHistory.length} 次 · 最高 ${best} 分`;
      const rows = state.mockHistory.slice(0, 5).map((h) => {
        const cls = h.score >= 90 ? 'ok' : h.score >= 60 ? 'warn' : 'bad';
        const dStr = new Date(h.date).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
        return `
          <div class="history-row">
            <div>
              <div style="font-size:0.86rem;font-weight:600;">${h.total} 題模擬考（${h.correct}/${h.total} 題對）</div>
              <div class="muted" style="font-size:0.75rem;">${dStr} · 用時 ${formatDuration(h.durationSec)}</div>
            </div>
            <div class="history-score ${cls}">${h.score} 分</div>
          </div>
        `;
      }).join('');
      histEl.innerHTML = `<div class="history-list">${rows}</div>`;
    }

    updateMistakeBadges();
  }

  // ==================== Practice Filter & Session ====================
  function setPracticeFilter(group, val) {
    if (group === 'limit') pf.limit = Number(val);
    else pf[group] = val;

    const container = $(`pf-${group}`);
    if (container) {
      container.querySelectorAll('.chip').forEach((c) => {
        c.classList.toggle('active', c.dataset.val === String(val));
      });
    }
    renderPracticeSetupCounts();
  }

  function getPracticePool() {
    const kw = (pf.keyword || '').trim().toLowerCase();
    let pool = QUESTIONS.filter((q) => {
      if (pf.cat !== 'all' && String(q.cat) !== String(pf.cat)) return false;
      const st = state.stats[q.id];
      if (pf.status === 'unseen' && st && st.attempts > 0) return false;
      if (pf.status === 'wrong' && !state.mistakes[q.id]) return false;
      if (pf.status === 'bookmark' && !state.bookmarks.includes(q.id)) return false;
      if (kw) {
        const hay = `${q.id} ${q.stem} ${q.options.join(' ')} ${q.code || ''}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    if (pf.order === 'rand') {
      pool = shuffleArray(pool);
    } else if (pf.order === 'smart') {
      pool = pool.slice().sort((a, b) => {
        const sa = state.mistakes[a.id]?.count || 0;
        const sb = state.mistakes[b.id]?.count || 0;
        if (sa !== sb) return sb - sa;
        const ua = state.stats[a.id]?.attempts || 0;
        const ub = state.stats[b.id]?.attempts || 0;
        if ((ua === 0) !== (ub === 0)) return ua === 0 ? -1 : 1;
        return Math.random() - 0.5;
      });
    }

    if (pf.limit > 0 && pool.length > pf.limit) {
      pool = pool.slice(0, pf.limit);
    }
    return pool;
  }

  function renderPracticeSetupCounts() {
    if (practiceSession) {
      $('practice-setup').style.display = 'none';
      $('practice-runner').style.display = 'block';
      return;
    }
    $('practice-setup').style.display = 'block';
    $('practice-runner').style.display = 'none';

    const pool = getPracticePool();
    $('practice-pool-count').textContent = `符合條件：${pool.length} 題`;
    $('btn-start-practice').disabled = pool.length === 0;
    $('btn-start-practice').textContent = pool.length === 0 ? '沒有符合條件的題目' : `開始練習（${pool.length} 題）`;

    const resumeBtn = $('btn-resume-practice');
    if (state.savedPractice && state.savedPractice.items?.length > 0) {
      resumeBtn.style.display = 'inline-flex';
      resumeBtn.textContent = `繼續上次進度（第 ${state.savedPractice.idx + 1}/${state.savedPractice.items.length} 題）`;
    } else {
      resumeBtn.style.display = 'none';
    }
  }

  function buildOptionOrder(q, allowShuffle) {
    if (!allowShuffle) return [0, 1, 2, 3];
    return shuffleArray([0, 1, 2, 3]);
  }

  function startPracticeSession(customIds = null, customMode = null) {
    const mode = customMode || pf.mode;
    const list = customIds ? customIds.map((id) => Q_MAP.get(id)).filter(Boolean) : getPracticePool();
    if (list.length === 0) {
      showToast('目前沒有符合條件的題目');
      return;
    }
    practiceSession = {
      mode,
      idx: 0,
      items: list.map((q) => ({
        id: q.id,
        order: buildOptionOrder(q, state.settings.shuffleOptions && mode === 'quiz'),
        picked: null, // original 1..4 option number
      })),
    };
    state.savedPractice = practiceSession;
    saveState();
    $('practice-setup').style.display = 'none';
    $('practice-runner').style.display = 'block';
    renderPracticeQuestion();
  }

  function resumePracticeSession() {
    if (!state.savedPractice) return;
    practiceSession = state.savedPractice;
    $('practice-setup').style.display = 'none';
    $('practice-runner').style.display = 'block';
    renderPracticeQuestion();
  }

  function exitPracticeSession() {
    practiceSession = null;
    $('practice-runner').style.display = 'none';
    $('practice-setup').style.display = 'block';
    renderPracticeSetupCounts();
    renderDashboard();
  }

  function renderPracticeQuestion() {
    const s = practiceSession;
    if (!s || !s.items.length) return;
    const item = s.items[s.idx];
    const q = Q_MAP.get(item.id);
    if (!q) return;

    const total = s.items.length;
    $('pr-progress-text').textContent = `${s.idx + 1} / ${total}`;
    $('pr-progress-fill').style.width = `${Math.round(((s.idx + 1) / total) * 100)}%`;

    const toggleBtn = $('btn-pr-toggle-mode');
    toggleBtn.textContent = s.mode === 'memorize' ? '切回測驗' : '背題';
    toggleBtn.classList.toggle('active', s.mode === 'memorize');

    $('pr-q-id').textContent = q.id;
    $('pr-q-cat').textContent = q.catName;

    const wrongInfo = state.mistakes[q.id];
    const wrongPill = $('pr-q-wrong-pill');
    if (wrongInfo && wrongInfo.count > 0) {
      wrongPill.style.display = 'inline-block';
      wrongPill.textContent = `曾錯 ${wrongInfo.count} 次`;
    } else {
      wrongPill.style.display = 'none';
    }

    $('pr-q-stem').textContent = q.stem;
    const codeEl = $('pr-q-code');
    if (q.code) {
      codeEl.style.display = 'block';
      codeEl.textContent = q.code;
    } else {
      codeEl.style.display = 'none';
    }

    const revealed = s.mode === 'memorize' || item.picked !== null;
    const optsEl = $('pr-options');
    optsEl.innerHTML = item.order.map((origIdx, dispIdx) => {
      const origNum = origIdx + 1;
      let cls = 'opt-btn';
      if (revealed) {
        if (origNum === q.ans) cls += ' correct';
        else if (item.picked === origNum) cls += ' wrong';
      }
      return `
        <button class="${cls}" type="button" data-orig-num="${origNum}" ${revealed ? 'disabled' : ''}>
          <span class="opt-num">${dispIdx + 1}</span>
          <span class="opt-text">${escapeHtml(q.options[origIdx])}</span>
        </button>
      `;
    }).join('');

    if (!revealed) {
      optsEl.querySelectorAll('.opt-btn').forEach((btn) => {
        btn.addEventListener('click', () => handlePracticeAnswer(Number(btn.dataset.origNum)));
      });
    }

    const hintBox = $('pr-hint-box');
    if (revealed) {
      const dispAnsIdx = item.order.indexOf(q.ans - 1);
      const ansLabel = `${CIRCLED[dispAnsIdx]} ${q.options[q.ans - 1]}`;
      hintBox.style.display = 'block';
      if (s.mode === 'memorize') {
        $('pr-result-label').textContent = '正解與解析';
        $('pr-result-label').style.color = 'var(--ok)';
      } else if (item.picked === q.ans) {
        $('pr-result-label').textContent = '答對了';
        $('pr-result-label').style.color = 'var(--ok)';
      } else {
        $('pr-result-label').textContent = '答錯了（已收入錯題本）';
        $('pr-result-label').style.color = '#fca5a5';
      }
      $('pr-ans-badge').textContent = `正解 ${CIRCLED[dispAnsIdx]}`;
      $('pr-hint-text').textContent = q.hint || `正確答案為 ${ansLabel}`;
    } else {
      hintBox.style.display = 'none';
    }

    // Bookmark & Prev/Next
    const isBm = state.bookmarks.includes(q.id);
    const bmBtn = $('pr-bookmark');
    bmBtn.textContent = isBm ? '★' : '☆';
    bmBtn.classList.toggle('starred', isBm);

    $('pr-prev').disabled = s.idx === 0;
    $('pr-next').textContent = s.idx === total - 1 ? '完成 ✓' : '下題 ›';
  }

  function recordQuestionAttempt(q, isCorrect) {
    const prev = state.stats[q.id] || { attempts: 0, correct: 0, wrong: 0, lastResult: null };
    prev.attempts += 1;
    if (isCorrect) {
      prev.correct += 1;
      prev.lastResult = 'ok';
      if (state.settings.removeMistakeOnCorrect && state.mistakes[q.id]) {
        delete state.mistakes[q.id];
      }
    } else {
      prev.wrong += 1;
      prev.lastResult = 'bad';
      const curM = state.mistakes[q.id] || { count: 0 };
      state.mistakes[q.id] = { count: curM.count + 1, updatedAt: Date.now() };
    }
    state.stats[q.id] = prev;
    updateMistakeBadges();
  }

  function handlePracticeAnswer(origNum) {
    const s = practiceSession;
    if (!s) return;
    const item = s.items[s.idx];
    if (item.picked !== null) return;
    const q = Q_MAP.get(item.id);
    item.picked = origNum;
    const isOk = origNum === q.ans;
    recordQuestionAttempt(q, isOk);
    state.savedPractice = s;
    saveState();
    renderPracticeQuestion();

    if (isOk && state.settings.autoNext && s.idx < s.items.length - 1) {
      clearTimeout(handlePracticeAnswer._t);
      handlePracticeAnswer._t = setTimeout(() => {
        if (practiceSession === s && s.idx < s.items.length - 1) {
          s.idx += 1;
          state.savedPractice = s;
          saveState();
          renderPracticeQuestion();
        }
      }, 420);
    }
  }

  function toggleBookmark(qId) {
    const idx = state.bookmarks.indexOf(qId);
    if (idx >= 0) {
      state.bookmarks.splice(idx, 1);
      showToast('已取消收藏');
    } else {
      state.bookmarks.push(qId);
      showToast('已加入收藏');
    }
    saveState();
    updateMistakeBadges();
  }

  function openPracticeGridSheet() {
    if (!practiceSession) return;
    const s = practiceSession;
    const cells = s.items.map((it, i) => {
      const q = Q_MAP.get(it.id);
      let cls = 'num-cell';
      if (i === s.idx) cls += ' current';
      if (it.picked !== null) cls += it.picked === q.ans ? ' ok' : ' bad';
      return `<button class="${cls}" type="button" data-jump-idx="${i}">${i + 1}</button>`;
    }).join('');
    openSheet(`練習題號（${s.idx + 1}/${s.items.length}）`, `<div class="num-grid">${cells}</div>`);
    $('sheet-body').querySelectorAll('[data-jump-idx]').forEach((b) => {
      b.addEventListener('click', () => {
        s.idx = Number(b.dataset.jumpIdx);
        state.savedPractice = s;
        saveState();
        closeSheet();
        renderPracticeQuestion();
      });
    });
  }

  // ==================== Official Mock Exam ====================
  let mockCfg = { strategy: 'official', count: 80 };

  function renderMockLobby() {
    if (mockSession) {
      $('mock-lobby').style.display = 'none';
      $('mock-result').style.display = 'none';
      $('mock-runner').style.display = 'block';
      document.body.classList.add('exam-focus');
      return;
    }
    document.body.classList.remove('exam-focus');
    $('mock-lobby').style.display = 'block';
    $('mock-runner').style.display = 'none';
    $('mock-result').style.display = 'none';

    const resumeBtn = $('btn-resume-mock');
    if (state.savedMock && state.savedMock.items?.length > 0) {
      resumeBtn.style.display = 'inline-flex';
      const ansCnt = state.savedMock.items.filter((i) => i.picked !== null).length;
      resumeBtn.textContent = `恢復模擬考（已答 ${ansCnt}/${state.savedMock.items.length} · 剩 ${formatDuration(state.savedMock.remainingSec)}）`;
    } else {
      resumeBtn.style.display = 'none';
    }
  }

  function sampleMockQuestions(totalCount, strategy) {
    if (strategy === 'official' && totalCount === 80) {
      // Proportional to 238 / 228 / 69 / 65 -> 32 / 30 / 9 / 9 = 80
      const quotas = { 1: 32, 2: 30, 3: 9, 4: 9 };
      let chosen = [];
      for (const cat of CATEGORIES) {
        const pool = shuffleArray(QUESTIONS.filter((q) => q.cat === cat.id));
        chosen = chosen.concat(pool.slice(0, quotas[cat.id]));
      }
      return shuffleArray(chosen);
    }
    if (strategy === 'weak') {
      const scored = QUESTIONS.slice().sort((a, b) => {
        const wa = state.mistakes[a.id]?.count || 0;
        const wb = state.mistakes[b.id]?.count || 0;
        if (wa !== wb) return wb - wa;
        const sa = state.stats[a.id];
        const sb = state.stats[b.id];
        const rateA = sa && sa.attempts ? sa.correct / sa.attempts : 0.4;
        const rateB = sb && sb.attempts ? sb.correct / sb.attempts : 0.4;
        return rateA - rateB + (Math.random() - 0.5) * 0.25;
      });
      return shuffleArray(scored.slice(0, totalCount));
    }
    return shuffleArray(QUESTIONS).slice(0, totalCount);
  }

  function startMockExam() {
    const total = Number(mockCfg.count);
    const durationSec = total === 80 ? 100 * 60 : 25 * 60;
    const pickedQs = sampleMockQuestions(total, mockCfg.strategy);

    mockSession = {
      total,
      durationSec,
      remainingSec: durationSec,
      strategy: mockCfg.strategy,
      idx: 0,
      paused: false,
      items: pickedQs.map((q) => ({
        id: q.id,
        order: buildOptionOrder(q, state.settings.shuffleOptions),
        picked: null,
        flagged: false,
      })),
    };
    state.savedMock = mockSession;
    saveState();

    $('mock-lobby').style.display = 'none';
    $('mock-result').style.display = 'none';
    $('mock-runner').style.display = 'block';
    document.body.classList.add('exam-focus');
    startMockTimer();
    renderMockQuestion();
  }

  function resumeMockExam() {
    if (!state.savedMock) return;
    mockSession = state.savedMock;
    mockSession.paused = false;
    $('mock-lobby').style.display = 'none';
    $('mock-result').style.display = 'none';
    $('mock-runner').style.display = 'block';
    document.body.classList.add('exam-focus');
    startMockTimer();
    renderMockQuestion();
  }

  function startMockTimer() {
    clearInterval(mockTimerId);
    updateMockTimerDisplay();
    mockTimerId = setInterval(() => {
      if (!mockSession || mockSession.paused) return;
      mockSession.remainingSec -= 1;
      if (mockSession.remainingSec % 5 === 0) {
        state.savedMock = mockSession;
        saveState();
      }
      updateMockTimerDisplay();
      if (mockSession.remainingSec <= 0) {
        clearInterval(mockTimerId);
        showToast('測驗時間到，自動交卷');
        finishMockExam();
      }
    }, 1000);
  }

  function updateMockTimerDisplay() {
    if (!mockSession) return;
    const el = $('mock-timer');
    el.textContent = formatDuration(mockSession.remainingSec);
    el.classList.toggle('urgent', mockSession.remainingSec <= 600);
    $('btn-mock-pause').textContent = mockSession.paused ? '繼續' : '暫停';
  }

  function renderMockQuestion() {
    const s = mockSession;
    if (!s) return;
    const item = s.items[s.idx];
    const q = Q_MAP.get(item.id);
    if (!q) return;

    const ansCount = s.items.filter((i) => i.picked !== null).length;
    $('mock-answered-count').textContent = `${ansCount}/${s.total}`;
    $('mock-progress-fill').style.width = `${Math.round(((s.idx + 1) / s.total) * 100)}%`;

    $('mock-q-no').textContent = `第 ${s.idx + 1} / ${s.total} 題`;
    $('mock-q-cat').textContent = q.catName;
    $('mock-q-orig').textContent = q.id;
    $('mock-q-stem').textContent = q.stem;

    const codeEl = $('mock-q-code');
    if (q.code) {
      codeEl.style.display = 'block';
      codeEl.textContent = q.code;
    } else {
      codeEl.style.display = 'none';
    }

    const optsEl = $('mock-options');
    optsEl.innerHTML = item.order.map((origIdx, dispIdx) => {
      const origNum = origIdx + 1;
      const cls = item.picked === origNum ? 'opt-btn selected' : 'opt-btn';
      return `
        <button class="${cls}" type="button" data-orig-num="${origNum}">
          <span class="opt-num">${dispIdx + 1}</span>
          <span class="opt-text">${escapeHtml(q.options[origIdx])}</span>
        </button>
      `;
    }).join('');

    optsEl.querySelectorAll('.opt-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        item.picked = Number(btn.dataset.origNum);
        state.savedMock = s;
        saveState();
        renderMockQuestion();
      });
    });

    const flagBtn = $('mock-flag');
    flagBtn.classList.toggle('flagged', !!item.flagged);
    $('mock-prev').disabled = s.idx === 0;
    $('mock-next').textContent = s.idx === s.total - 1 ? '檢查交卷' : '下題 ›';
  }

  function openMockGridSheet() {
    if (!mockSession) return;
    const s = mockSession;
    const cells = s.items.map((it, i) => {
      let cls = 'num-cell';
      if (i === s.idx) cls += ' current';
      if (it.picked !== null) cls += ' answered';
      if (it.flagged) cls += ' flagged';
      return `<button class="${cls}" type="button" data-m-idx="${i}">${i + 1}</button>`;
    }).join('');
    const unans = s.items.filter((i) => i.picked === null).length;
    openSheet(`模擬考作答卡（未答 ${unans} 題）`, `
      <div class="muted">白底表示已答，藍點表示標記待檢查。答錯不倒扣，交卷前請確認所有題目皆已作答。</div>
      <div class="num-grid">${cells}</div>
    `);
    $('sheet-body').querySelectorAll('[data-m-idx]').forEach((b) => {
      b.addEventListener('click', () => {
        s.idx = Number(b.dataset.mIdx);
        closeSheet();
        renderMockQuestion();
      });
    });
  }

  function promptSubmitMock() {
    if (!mockSession) return;
    const unans = mockSession.items.filter((i) => i.picked === null).length;
    const msg = unans > 0
      ? `尚有 ${unans} 題未作答（正式考試答錯不倒扣）。確定現在交卷嗎？`
      : '全部題目皆已作答！確定交卷結算成績？';
    openSheet('確認交卷', `
      <p style="margin:0;color:var(--text-2);">${msg}</p>
      <div style="display:flex;gap:8px;">
        <button class="btn-ghost full" id="sheet-cancel-submit" type="button">繼續作答</button>
        <button class="btn-primary full" id="sheet-confirm-submit" type="button">立即交卷</button>
      </div>
    `);
    $('sheet-cancel-submit').onclick = closeSheet;
    $('sheet-confirm-submit').onclick = () => {
      closeSheet();
      finishMockExam();
    };
  }

  function finishMockExam() {
    const s = mockSession;
    if (!s) return;
    clearInterval(mockTimerId);
    document.body.classList.remove('exam-focus');

    let correctCount = 0;
    const catBreakdown = { 1: { ok: 0, tot: 0 }, 2: { ok: 0, tot: 0 }, 3: { ok: 0, tot: 0 }, 4: { ok: 0, tot: 0 } };
    const wrongIds = [];

    for (const item of s.items) {
      const q = Q_MAP.get(item.id);
      const isOk = item.picked === q.ans;
      catBreakdown[q.cat].tot += 1;
      if (isOk) {
        correctCount += 1;
        catBreakdown[q.cat].ok += 1;
      } else {
        wrongIds.push(q.id);
      }
      recordQuestionAttempt(q, isOk);
    }

    const perQ = 100 / s.total; // 1.25 for 80 questions
    const score = Math.round(correctCount * perQ * 100) / 100;
    const usedSec = Math.max(1, s.durationSec - s.remainingSec);

    state.mockHistory.unshift({
      date: Date.now(),
      total: s.total,
      correct: correctCount,
      score,
      durationSec: usedSec,
      strategy: s.strategy,
      cats: catBreakdown,
    });
    if (state.mockHistory.length > 30) state.mockHistory.length = 30;

    state.savedMock = null;
    saveState();

    const finishedSession = s;
    mockSession = null;

    renderMockResult(finishedSession, score, correctCount, usedSec, catBreakdown, wrongIds);
  }

  function renderMockResult(session, score, correctCount, usedSec, catBreakdown, wrongIds) {
    $('mock-runner').style.display = 'none';
    $('mock-lobby').style.display = 'none';
    const resEl = $('mock-result');
    resEl.style.display = 'block';

    const target = state.settings.targetScore;
    const cls = score >= target ? 'ok' : score >= 60 ? 'warn' : 'bad';
    let badgeText = '';
    if (score >= target) badgeText = `達成 ${target} 分目標！`;
    else if (score >= 60) badgeText = `已及格（60+），距離 ${target} 分還差 ${Math.ceil((target - score) / (100 / session.total))} 題`;
    else badgeText = `未達 60 分及格線（需再對 ${Math.ceil((60 - score) / (100 / session.total))} 題）`;

    const catHtml = CATEGORIES.map((c) => {
      const b = catBreakdown[c.id];
      if (!b || b.tot === 0) return '';
      const p = Math.round((b.ok / b.tot) * 100);
      return `
        <div class="rules-list" style="margin-bottom:6px;">
          <li><span>${escapeHtml(c.short)}</span><strong>${b.ok} / ${b.tot} 題 (${p}%)</strong></li>
        </div>
      `;
    }).join('');

    resEl.innerHTML = `
      <div class="card result-hero">
        <span class="result-pill ${cls}">${badgeText}</span>
        <div class="result-score ${cls}">${score} <small style="font-size:1rem;">分</small></div>
        <div class="muted">答對 ${correctCount} / ${session.total} 題 · 用時 ${formatDuration(usedSec)} · 錯題已自動收錄</div>
        <div class="setup-actions mt-16">
          ${wrongIds.length > 0 ? `<button class="btn-primary full" id="btn-drill-mock-wrong" type="button">立刻重練本次錯題（${wrongIds.length} 題）</button>` : ''}
          <button class="btn-ghost full" id="btn-back-mock-lobby" type="button">返回模擬考大廳</button>
        </div>
      </div>

      <div class="card mt-12">
        <div class="rules-title">各工作項目表現</div>
        ${catHtml}
      </div>

      <div class="section-head">
        <h2>逐題檢討</h2>
        <div class="chip-row" id="result-filter-chips">
          <button class="chip active" data-rf="wrong" type="button">只看錯題 (${wrongIds.length})</button>
          <button class="chip" data-rf="all" type="button">全部 (${session.total})</button>
        </div>
      </div>
      <div id="mock-review-list"></div>
    `;

    if (wrongIds.length > 0) {
      $('btn-drill-mock-wrong').onclick = () => {
        switchTab('practice');
        startPracticeSession(wrongIds, 'quiz');
      };
    }
    $('btn-back-mock-lobby').onclick = () => {
      resEl.style.display = 'none';
      renderMockLobby();
    };

    const renderReviewItems = (onlyWrong) => {
      const listHtml = session.items.map((it, idx) => {
        const q = Q_MAP.get(it.id);
        const isOk = it.picked === q.ans;
        if (onlyWrong && isOk) return '';
        const pickedText = it.picked ? `${CIRCLED[it.picked - 1]} ${q.options[it.picked - 1]}` : '未作答';
        const ansText = `${CIRCLED[q.ans - 1]} ${q.options[q.ans - 1]}`;
        return `
          <div class="review-item ${isOk ? '' : 'is-wrong'}">
            <div class="q-meta">
              <span class="q-tag">第 ${idx + 1} 題 · ${q.id}</span>
              <span class="q-cat" style="color:${isOk ? 'var(--ok)' : '#fca5a5'};font-weight:650;">${isOk ? '正確' : '錯誤'}</span>
            </div>
            <div style="font-weight:600;margin-bottom:8px;">${escapeHtml(q.stem)}</div>
            ${q.code ? `<pre class="q-code">${escapeHtml(q.code)}</pre>` : ''}
            <div style="font-size:0.84rem;color:var(--text-2);">你的作答：${escapeHtml(pickedText)}</div>
            <div style="font-size:0.84rem;color:var(--ok);font-weight:650;margin-top:3px;">正確答案：${escapeHtml(ansText)}</div>
            <div style="font-size:0.8rem;color:var(--text-3);margin-top:6px;">${escapeHtml(q.hint || '')}</div>
          </div>
        `;
      }).join('');
      $('mock-review-list').innerHTML = listHtml || `<div class="empty-state">全數答對，太強了！</div>`;
    };

    renderReviewItems(wrongIds.length > 0);
    if (wrongIds.length === 0) {
      $('result-filter-chips').querySelector('[data-rf="wrong"]').classList.remove('active');
      $('result-filter-chips').querySelector('[data-rf="all"]').classList.add('active');
    }

    $('result-filter-chips').querySelectorAll('.chip').forEach((ch) => {
      ch.addEventListener('click', () => {
        $('result-filter-chips').querySelectorAll('.chip').forEach((x) => x.classList.remove('active'));
        ch.classList.add('active');
        renderReviewItems(ch.dataset.rf === 'wrong');
      });
    });
  }

  // ==================== Mistake Notebook & Bookmarks ====================
  function getMistakeFilteredIds() {
    const cat = $('mt-cat-filter').value;
    let ids = mistakeSub === 'wrong'
      ? Object.keys(state.mistakes).sort((a, b) => (state.mistakes[b]?.count || 0) - (state.mistakes[a]?.count || 0))
      : state.bookmarks.slice().reverse();

    if (cat !== 'all') {
      ids = ids.filter((id) => String(Q_MAP.get(id)?.cat) === cat);
    }
    return ids;
  }

  function renderMistakesView() {
    updateMistakeBadges();
    const ids = getMistakeFilteredIds();
    const listEl = $('mistake-list');

    $('btn-drill-mistakes').disabled = ids.length === 0;
    $('btn-drill-mistakes').textContent = `重練 (${ids.length} 題)`;

    if (ids.length === 0) {
      listEl.innerHTML = `<div class="empty-state">${
        mistakeSub === 'wrong'
          ? '目前沒有錯題。做模擬考或刷題時答錯的題目會自動收錄到這裡。'
          : '目前沒有收藏題目。做題時點選底部「☆」即可收藏難題。'
      }</div>`;
      return;
    }

    listEl.innerHTML = ids.map((id) => {
      const q = Q_MAP.get(id);
      if (!q) return '';
      const wrongCnt = state.mistakes[id]?.count || 0;
      return `
        <div class="bank-item">
          <div class="bank-item-head">
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="q-tag">${q.id}</span>
              <span class="q-cat">${escapeHtml(q.catName)}</span>
              ${wrongCnt > 0 ? `<span class="q-wrong-pill">錯 ${wrongCnt} 次</span>` : ''}
            </div>
            <button class="btn-mini" type="button" data-rm-id="${q.id}">${mistakeSub === 'wrong' ? '移出' : '取消收藏'}</button>
          </div>
          <div style="font-weight:600;">${escapeHtml(q.stem)}</div>
          ${q.code ? `<pre class="q-code mt-8">${escapeHtml(q.code)}</pre>` : ''}
          <div class="bank-opts">
            ${q.options.map((op, i) => `<div class="bank-opt ${i + 1 === q.ans ? 'is-ans' : ''}">${CIRCLED[i]} ${escapeHtml(op)}</div>`).join('')}
          </div>
          <div class="muted" style="font-size:0.78rem;margin-top:8px;">${escapeHtml(q.hint || '')}</div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('[data-rm-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.rmId;
        if (mistakeSub === 'wrong') delete state.mistakes[id];
        else state.bookmarks = state.bookmarks.filter((b) => b !== id);
        saveState();
        renderMistakesView();
      });
    });
  }

  // ==================== Question Bank Search & Cheat Sheet ====================
  function renderBankView() {
    if (bankSub === 'cheatsheet') {
      $('bank-search-pane').style.display = 'none';
      $('bank-cheatsheet-pane').style.display = 'block';
      renderCheatSheet();
      return;
    }
    $('bank-search-pane').style.display = 'block';
    $('bank-cheatsheet-pane').style.display = 'none';

    const kw = ($('bank-keyword').value || '').trim().toLowerCase();
    const cat = $('bank-cat-filter').value;
    const filtered = QUESTIONS.filter((q) => {
      if (cat !== 'all' && String(q.cat) !== cat) return false;
      if (kw) {
        const hay = `${q.id} ${q.stem} ${q.options.join(' ')} ${q.code || ''}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    $('bank-count-bar').textContent = `符合 ${filtered.length} 題（總計 600 題）`;
    const slice = filtered.slice(0, bankVisibleLimit);

    $('bank-list').innerHTML = slice.map((q) => {
      const isBm = state.bookmarks.includes(q.id);
      return `
        <div class="bank-item ${bankShowAns ? '' : 'hide-ans'}">
          <div class="bank-item-head">
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="q-tag">${q.id}</span>
              <span class="q-cat">${escapeHtml(q.catName)}</span>
            </div>
            <button class="btn-mini" type="button" data-bank-bm="${q.id}">${isBm ? '★ 已收藏' : '☆ 收藏'}</button>
          </div>
          <div style="font-weight:600;">${escapeHtml(q.stem)}</div>
          ${q.code ? `<pre class="q-code mt-8">${escapeHtml(q.code)}</pre>` : ''}
          <div class="bank-opts">
            ${q.options.map((op, i) => `<div class="bank-opt ${i + 1 === q.ans ? 'is-ans' : ''}">${CIRCLED[i]} ${escapeHtml(op)}</div>`).join('')}
          </div>
        </div>
      `;
    }).join('') || `<div class="empty-state">找不到符合「${escapeHtml(kw)}」的題目</div>`;

    $('bank-list').querySelectorAll('[data-bank-bm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        toggleBookmark(btn.dataset.bankBm);
        renderBankView();
      });
    });

    const loadMoreBtn = $('btn-bank-load-more');
    if (filtered.length > bankVisibleLimit) {
      loadMoreBtn.style.display = 'inline-flex';
      loadMoreBtn.textContent = `載入更多（還有 ${filtered.length - bankVisibleLimit} 題）`;
    } else {
      loadMoreBtn.style.display = 'none';
    }
  }

  function renderCheatSheet() {
    const pane = $('bank-cheatsheet-pane');
    if (pane.dataset.rendered) return;
    pane.dataset.rendered = '1';
    pane.innerHTML = `
      <details class="cheat-card" open>
        <summary>1. 必考通訊埠 (Port) 與網路協定</summary>
        <div class="cheat-body">
          <table class="cheat-table">
            <thead><tr><th>協定</th><th>Port</th><th>用途說明</th></tr></thead>
            <tbody>
              <tr><td>FTP</td><td>21</td><td>檔案傳輸協定（put 上傳、get 下載、pwd 查遠端目錄、anonymous 匿名登入）</td></tr>
              <tr><td>SMTP</td><td>25</td><td>寄信 / 外寄郵件伺服器</td></tr>
              <tr><td>DNS</td><td>53</td><td>網域名稱翻譯成 IP 位址</td></tr>
              <tr><td>HTTP</td><td>80</td><td>全球資訊網 WWW 網頁瀏覽</td></tr>
              <tr><td>POP3</td><td>110</td><td>收信 / 內收郵件伺服器</td></tr>
              <tr><td>DHCP</td><td>—</td><td>動態主機配置協定（自動分配 IP）</td></tr>
              <tr><td>NAT</td><td>—</td><td>以單一實體 IP 轉換區網內多組虛擬 IP</td></tr>
            </tbody>
          </table>
        </div>
      </details>

      <details class="cheat-card">
        <summary>2. IPv4 位址、遮罩與雙絞線規格</summary>
        <div class="cheat-body">
          <table class="cheat-table">
            <tbody>
              <tr><td>IPv4 長度</td><td>32 bits = 4 Bytes（點分十進制，各段 0~255）</td></tr>
              <tr><td>IPv6 長度</td><td>128 bits</td></tr>
              <tr><td>127.0.0.1</td><td>本機自我迴路測試（IIS 測試用，非私有位址）</td></tr>
              <tr><td>私有 IP</td><td>Class A: 10.x / Class B: 172.16~31.x / Class C: 192.168.x</td></tr>
              <tr><td>Class C 遮罩</td><td>255.255.255.0（每區組 256 個 IP）</td></tr>
              <tr><td>RJ-45 腳位</td><td>100BASE-T 用 1、2、3、6 腳；1000BASE-T 四對全用</td></tr>
              <tr><td>UTP 最遠距</td><td>集線器到工作站最遠 100 公尺；單模光纖最遠</td></tr>
              <tr><td>OSI 階層</td><td>實體層(中繼器) · 資料鏈結層(MAC/橋接器) · 網路層(IP/路由器) · 應用層(E-mail)</td></tr>
            </tbody>
          </table>
        </div>
      </details>

      <details class="cheat-card">
        <summary>3. 數制、補數、編碼與記憶體</summary>
        <div class="cheat-body">
          <table class="cheat-table">
            <tbody>
              <tr><td>單位進位</td><td>1K = 2¹⁰ = 1024、1M = 2²⁰；bit &lt; byte &lt; KB &lt; MB &lt; GB &lt; TB</td></tr>
              <tr><td>ASCII / BIG5</td><td>ASCII 為 7 位元（英數字 1 Byte）；BIG-5 中文每字 2 Bytes；UNICODE 涵蓋各國文字</td></tr>
              <tr><td>8-bit 範圍</td><td>2 的補數表示有號整數範圍為 -128 ~ +127</td></tr>
              <tr><td>位址線定址</td><td>16 條 = 64KB；32 條 = 4GB</td></tr>
              <tr><td>存取速度</td><td>L1 Cache &gt; L2 Cache &gt; RAM &gt; 硬碟 &gt; 光碟 &gt; 軟碟（磁帶為循序存取）</td></tr>
              <tr><td>光碟單倍速</td><td>CD-ROM = 150KB/s（音效 44.1KHz）；DVD-ROM = 1350KB/s</td></tr>
            </tbody>
          </table>
        </div>
      </details>

      <details class="cheat-card">
        <summary>4. HTML5、CSS 與網頁圖檔格式</summary>
        <div class="cheat-body">
          <table class="cheat-table">
            <tbody>
              <tr><td>HTML5 標籤</td><td>&lt;article&gt; 獨立內容、&lt;footer&gt; 版權頁尾、&lt;canvas&gt; 繪圖、&lt;code&gt; 程式碼</td></tr>
              <tr><td>超連結目標</td><td>_blank 開新視窗、_self 原視窗；書籤用 #名稱；mailto:?subject= 主旨</td></tr>
              <tr><td>CSS 選擇器</td><td>.class 用點號、#id 用井字號；:visited 點選過、:active 作用中、:hover 滑鼠移入</td></tr>
              <tr><td>CSS 盒模型</td><td>margin 外邊界、padding 內容與邊框留白、color 文字色（無 font-type）</td></tr>
              <tr><td>圖檔比較</td><td>GIF 256色/透明/動畫/無失真；JPG 全彩/破壞性壓縮/非向量；PNG 全彩/透明；TIF 不適合網頁</td></tr>
              <tr><td>前後端區分</td><td>Client 端：JavaScript/VBScript/ActiveX；Server 端：PHP(&lt;?)、ASP.NET(&lt;%)、JSP、Servlet</td></tr>
            </tbody>
          </table>
        </div>
      </details>

      <details class="cheat-card">
        <summary>5. Windows 快捷鍵、指令與資安防護</summary>
        <div class="cheat-body">
          <table class="cheat-table">
            <tbody>
              <tr><td>網路指令</td><td>ipconfig 查本機 IP、tracert 查路徑、ping 測連通</td></tr>
              <tr><td>截圖與刪除</td><td>PrintScreen 全螢幕、Alt+PrintScreen 作用中視窗；Shift+Del 直接永久刪除</td></tr>
              <tr><td>選取與拖曳</td><td>Shift 連續選取、Ctrl 不連續選取；同磁碟拖曳=搬移、跨磁碟拖曳=複製</td></tr>
              <tr><td>Linux 基礎</td><td>管理者帳號 root；SWAP 建議為實體記憶體 2 倍（4GB → 8GB）</td></tr>
              <tr><td>雲端服務</td><td>Gmail / YouTube 屬 SaaS；NIST 無「內容即服務 CaaS」與「企業雲 Business Cloud」</td></tr>
              <tr><td>資安與機房</td><td>UPS 維護電源品質；機房火災用二氧化碳滅火器；身分證：英文=地區、首碼=性別、末碼=檢查碼</td></tr>
            </tbody>
          </table>
        </div>
      </details>
    `;
  }

  // ==================== Settings & Backup Sheet ====================
  function openSettingsSheet() {
    const s = state.settings;
    openSheet('設定與資料管理', `
      <div class="filter-group">
        <label class="filter-label" for="set-exam-date">考試日期（預設 2 月初）</label>
        <input class="input-field" id="set-exam-date" type="date" value="${escapeHtml(s.examDate)}">
      </div>

      <div class="filter-group">
        <label class="filter-label" for="set-target-score">目標分數</label>
        <input class="input-field" id="set-target-score" type="number" min="60" max="100" value="${s.targetScore}">
      </div>

      <div>
        <div class="setting-row">
          <div>
            <div style="font-weight:600;font-size:0.9rem;">大字體模式（手機閱讀更舒適）</div>
            <div class="muted" style="font-size:0.76rem;">放大題幹與選項文字</div>
          </div>
          <label class="switch"><input type="checkbox" id="set-font-lg" ${s.fontLg ? 'checked' : ''}><span class="slider"></span></label>
        </div>

        <div class="setting-row">
          <div>
            <div style="font-weight:600;font-size:0.9rem;">刷題答對自動跳下一題</div>
            <div class="muted" style="font-size:0.76rem;">單手快速刷題時節省點擊</div>
          </div>
          <label class="switch"><input type="checkbox" id="set-auto-next" ${s.autoNext ? 'checked' : ''}><span class="slider"></span></label>
        </div>

        <div class="setting-row">
          <div>
            <div style="font-weight:600;font-size:0.9rem;">測驗時隨機打亂選項順序</div>
            <div class="muted" style="font-size:0.76rem;">避免背位置，真正記住題意與正解</div>
          </div>
          <label class="switch"><input type="checkbox" id="set-shuffle-opt" ${s.shuffleOptions ? 'checked' : ''}><span class="slider"></span></label>
        </div>

        <div class="setting-row">
          <div>
            <div style="font-weight:600;font-size:0.9rem;">答對後自動移出錯題本</div>
            <div class="muted" style="font-size:0.76rem;">關閉則保留在錯題本直到手動移出</div>
          </div>
          <label class="switch"><input type="checkbox" id="set-rm-mistake" ${s.removeMistakeOnCorrect ? 'checked' : ''}><span class="slider"></span></label>
        </div>
      </div>

      <div class="filter-group">
        <label class="filter-label">進度備份與轉移（電腦 ↔ 手機）</label>
        <div style="display:flex;gap:8px;">
          <button class="btn-ghost full" id="btn-export-json" type="button">匯出進度 JSON</button>
          <button class="btn-ghost full" id="btn-import-json" type="button">匯入進度 JSON</button>
          <input type="file" id="import-file-input" accept="application/json" style="display:none;">
        </div>
      </div>

      <button class="btn-ghost danger full" id="btn-reset-data" type="button">清除所有學習紀錄</button>
    `);

    $('set-exam-date').addEventListener('change', (e) => {
      state.settings.examDate = e.target.value || '2027-02-01';
      saveState();
      renderDashboard();
    });
    $('set-target-score').addEventListener('change', (e) => {
      state.settings.targetScore = Math.min(100, Math.max(60, Number(e.target.value) || 90));
      saveState();
      renderDashboard();
    });
    $('set-font-lg').addEventListener('change', (e) => {
      state.settings.fontLg = e.target.checked;
      applySettingsToDom();
      saveState();
    });
    $('set-auto-next').addEventListener('change', (e) => {
      state.settings.autoNext = e.target.checked;
      saveState();
    });
    $('set-shuffle-opt').addEventListener('change', (e) => {
      state.settings.shuffleOptions = e.target.checked;
      saveState();
    });
    $('set-rm-mistake').addEventListener('change', (e) => {
      state.settings.removeMistakeOnCorrect = e.target.checked;
      saveState();
    });

    $('btn-export-json').onclick = () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `web_design_17300_backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('已下載備份檔案');
    };

    $('btn-import-json').onclick = () => $('import-file-input').click();
    $('import-file-input').onchange = (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          if (!parsed || typeof parsed !== 'object' || !parsed.settings) throw new Error('bad');
          localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
          state = loadState();
          applySettingsToDom();
          closeSheet();
          renderDashboard();
          showToast('進度已成功匯入');
        } catch {
          showToast('檔案格式不正確');
        }
      };
      reader.readAsText(file);
    };

    $('btn-reset-data').onclick = () => {
      if (!confirm('確定要清除所有作答紀錄、錯題本、收藏與模擬考成績嗎？此動作無法復原。')) return;
      localStorage.removeItem(STORAGE_KEY);
      state = structuredCloneFallback(DEFAULT_STATE);
      practiceSession = null;
      mockSession = null;
      clearInterval(mockTimerId);
      applySettingsToDom();
      closeSheet();
      switchTab('dashboard');
      showToast('已重置所有紀錄');
    };
  }

  function openSheet(title, html) {
    $('sheet-title').textContent = title;
    $('sheet-body').innerHTML = html;
    $('sheet-backdrop').style.display = 'flex';
  }

  function closeSheet() {
    $('sheet-backdrop').style.display = 'none';
  }

  // ==================== Swipe Gesture Support ====================
  function bindSwipe(el, onLeft, onRight) {
    let sx = 0;
    let sy = 0;
    el.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
    }, { passive: true });
    el.addEventListener('touchend', (e) => {
      if (e.changedTouches.length !== 1) return;
      const dx = e.changedTouches[0].clientX - sx;
      const dy = e.changedTouches[0].clientY - sy;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0) onLeft();
        else onRight();
      }
    }, { passive: true });
  }

  // ==================== Event Bindings ====================
  function initEvents() {
    // Tab navigation
    document.querySelectorAll('.nav-item, .bnav-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
    $('brand-home').addEventListener('click', () => switchTab('dashboard'));

    // Settings sheet
    $('btn-open-settings').addEventListener('click', openSettingsSheet);
    $('sheet-close').addEventListener('click', closeSheet);
    $('sheet-backdrop').addEventListener('click', (e) => {
      if (e.target === $('sheet-backdrop')) closeSheet();
    });

    // Dashboard Quick Actions
    $('qa-official-mock').addEventListener('click', () => {
      mockCfg.strategy = 'official';
      mockCfg.count = 80;
      switchTab('mock');
      startMockExam();
    });
    $('qa-smart-sprint').addEventListener('click', () => {
      setPracticeFilter('cat', 'all');
      setPracticeFilter('status', 'all');
      setPracticeFilter('mode', 'quiz');
      setPracticeFilter('order', 'smart');
      setPracticeFilter('limit', '20');
      switchTab('practice');
      startPracticeSession();
    });
    $('qa-mistakes').addEventListener('click', () => {
      const mIds = Object.keys(state.mistakes);
      if (mIds.length === 0) {
        switchTab('mistakes');
        return;
      }
      switchTab('practice');
      startPracticeSession(mIds, 'quiz');
    });
    $('qa-memorize').addEventListener('click', () => {
      setPracticeFilter('cat', 'all');
      setPracticeFilter('status', 'unseen');
      setPracticeFilter('mode', 'memorize');
      setPracticeFilter('order', 'seq');
      setPracticeFilter('limit', '40');
      switchTab('practice');
      startPracticeSession();
    });

    // Practice filter chips
    ['cat', 'status', 'mode', 'order', 'limit'].forEach((group) => {
      $(`pf-${group}`).querySelectorAll('.chip').forEach((chip) => {
        chip.addEventListener('click', () => setPracticeFilter(group, chip.dataset.val));
      });
    });
    $('pf-search').addEventListener('input', (e) => {
      pf.keyword = e.target.value;
      renderPracticeSetupCounts();
    });
    $('btn-start-practice').addEventListener('click', () => startPracticeSession());
    $('btn-resume-practice').addEventListener('click', resumePracticeSession);
    $('btn-practice-exit').addEventListener('click', exitPracticeSession);
    $('btn-pr-grid').addEventListener('click', openPracticeGridSheet);
    $('btn-pr-toggle-mode').addEventListener('click', () => {
      if (!practiceSession) return;
      practiceSession.mode = practiceSession.mode === 'memorize' ? 'quiz' : 'memorize';
      state.savedPractice = practiceSession;
      saveState();
      renderPracticeQuestion();
    });

    $('pr-prev').addEventListener('click', () => {
      if (practiceSession && practiceSession.idx > 0) {
        practiceSession.idx -= 1;
        state.savedPractice = practiceSession;
        saveState();
        renderPracticeQuestion();
      }
    });
    $('pr-next').addEventListener('click', () => {
      if (!practiceSession) return;
      if (practiceSession.idx < practiceSession.items.length - 1) {
        practiceSession.idx += 1;
        state.savedPractice = practiceSession;
        saveState();
        renderPracticeQuestion();
      } else {
        state.savedPractice = null;
        saveState();
        showToast('本輪練習完成！');
        exitPracticeSession();
      }
    });
    $('pr-bookmark').addEventListener('click', () => {
      if (!practiceSession) return;
      toggleBookmark(practiceSession.items[practiceSession.idx].id);
      renderPracticeQuestion();
    });

    // Mock setup & runner
    $('mock-strategy').querySelectorAll('.chip').forEach((c) => {
      c.addEventListener('click', () => {
        mockCfg.strategy = c.dataset.val;
        $('mock-strategy').querySelectorAll('.chip').forEach((x) => x.classList.remove('active'));
        c.classList.add('active');
      });
    });
    $('mock-preset').querySelectorAll('.chip').forEach((c) => {
      c.addEventListener('click', () => {
        mockCfg.count = Number(c.dataset.val);
        $('mock-preset').querySelectorAll('.chip').forEach((x) => x.classList.remove('active'));
        c.classList.add('active');
      });
    });
    $('btn-start-mock').addEventListener('click', startMockExam);
    $('btn-resume-mock').addEventListener('click', resumeMockExam);
    $('btn-mock-pause').addEventListener('click', () => {
      if (!mockSession) return;
      mockSession.paused = !mockSession.paused;
      updateMockTimerDisplay();
      showToast(mockSession.paused ? '已暫停計時' : '繼續測驗');
    });
    $('btn-mock-grid').addEventListener('click', openMockGridSheet);
    $('btn-mock-submit').addEventListener('click', promptSubmitMock);
    $('mock-prev').addEventListener('click', () => {
      if (mockSession && mockSession.idx > 0) {
        mockSession.idx -= 1;
        renderMockQuestion();
      }
    });
    $('mock-next').addEventListener('click', () => {
      if (!mockSession) return;
      if (mockSession.idx < mockSession.total - 1) {
        mockSession.idx += 1;
        renderMockQuestion();
      } else {
        promptSubmitMock();
      }
    });
    $('mock-flag').addEventListener('click', () => {
      if (!mockSession) return;
      const it = mockSession.items[mockSession.idx];
      it.flagged = !it.flagged;
      state.savedMock = mockSession;
      saveState();
      renderMockQuestion();
    });

    // Mistakes view
    $('mistake-subtabs').querySelectorAll('.seg-btn').forEach((b) => {
      b.addEventListener('click', () => {
        mistakeSub = b.dataset.sub;
        $('mistake-subtabs').querySelectorAll('.seg-btn').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        renderMistakesView();
      });
    });
    $('mt-cat-filter').addEventListener('change', renderMistakesView);
    $('btn-drill-mistakes').addEventListener('click', () => {
      const ids = getMistakeFilteredIds();
      if (!ids.length) return;
      switchTab('practice');
      startPracticeSession(ids, 'quiz');
    });

    // Bank view
    $('bank-subtabs').querySelectorAll('.seg-btn').forEach((b) => {
      b.addEventListener('click', () => {
        bankSub = b.dataset.sub;
        $('bank-subtabs').querySelectorAll('.seg-btn').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        renderBankView();
      });
    });
    $('bank-keyword').addEventListener('input', () => {
      bankVisibleLimit = 40;
      renderBankView();
    });
    $('bank-cat-filter').addEventListener('change', () => {
      bankVisibleLimit = 40;
      renderBankView();
    });
    $('btn-toggle-bank-ans').addEventListener('click', () => {
      bankShowAns = !bankShowAns;
      $('btn-toggle-bank-ans').textContent = bankShowAns ? '隱藏答案' : '顯示答案';
      renderBankView();
    });
    $('btn-bank-load-more').addEventListener('click', () => {
      bankVisibleLimit += 60;
      renderBankView();
    });

    // Touch swipe on question cards
    bindSwipe($('pr-q-card'), () => $('pr-next').click(), () => $('pr-prev').click());
    bindSwipe($('mock-q-card'), () => $('mock-next').click(), () => $('mock-prev').click());

    // Keyboard shortcuts for desktop convenience
    document.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      if (currentTab === 'practice' && practiceSession) {
        if (e.key === 'ArrowRight') $('pr-next').click();
        else if (e.key === 'ArrowLeft') $('pr-prev').click();
        else if (['1', '2', '3', '4'].includes(e.key)) {
          const btn = $('pr-options').querySelectorAll('.opt-btn')[Number(e.key) - 1];
          if (btn && !btn.disabled) btn.click();
        }
      } else if (currentTab === 'mock' && mockSession) {
        if (e.key === 'ArrowRight') $('mock-next').click();
        else if (e.key === 'ArrowLeft') $('mock-prev').click();
        else if (['1', '2', '3', '4'].includes(e.key)) {
          const btn = $('mock-options').querySelectorAll('.opt-btn')[Number(e.key) - 1];
          if (btn) btn.click();
        }
      }
    });
  }

  // ==================== Boot ====================
  applySettingsToDom();
  initEvents();
  renderDashboard();
})();
