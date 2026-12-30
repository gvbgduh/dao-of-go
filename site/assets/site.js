(() => {
  const APPEARANCE_KEY = 'dao-of-go:site-appearance';
  const PROSE_KEY = 'dao-of-go:site-prose';

  function readPref(key, fallback, allowed) {
    try {
      const value = window.localStorage.getItem(key);
      return allowed.includes(value) ? value : fallback;
    } catch {
      return fallback;
    }
  }

  function writePref(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Ignore storage failures in private browsing.
    }
  }

  function applyAppearance(appearance) {
    const next = appearance === 'azure-light' ? 'azure-light' : 'azure-dark';
    document.documentElement.setAttribute('data-appearance', next);
    document.querySelectorAll('[data-toggle-appearance]').forEach((btn) => {
      const isLight = next === 'azure-light';
      btn.setAttribute('aria-pressed', String(isLight));
      const label = btn.querySelector('[data-appearance-label]');
      if (label) {
        label.textContent = isLight ? 'Azure Light Pavilion' : 'Azure Dark Pavilion';
      } else {
        btn.textContent = isLight ? 'Azure Light' : 'Azure Dark';
      }
    });
    writePref(APPEARANCE_KEY, next);
  }

  function applyProse(prose) {
    const next = prose === 'xianxia' ? 'xianxia' : 'classic';
    document.documentElement.setAttribute('data-prose', next);
    document.querySelectorAll('[data-toggle-prose]').forEach((btn) => {
      const isXianxia = next === 'xianxia';
      btn.setAttribute('aria-pressed', String(isXianxia));
      const label = btn.querySelector('[data-prose-label]');
      if (label) {
        label.textContent = isXianxia ? 'Xianxia Flavor' : 'Classic Mode';
      } else {
        btn.textContent = isXianxia ? 'Prose: Xianxia' : 'Prose: Classic';
      }
    });
    document.querySelectorAll('[data-prose-classic][data-prose-xianxia]').forEach((el) => {
      const val = next === 'xianxia'
        ? el.getAttribute('data-prose-xianxia')
        : el.getAttribute('data-prose-classic');
      if (val !== null) el.textContent = val;
    });
    document.querySelectorAll('[data-prose-block]').forEach((block) => {
      const target = block.getAttribute('data-prose-block');
      block.hidden = target !== next;
    });
    writePref(PROSE_KEY, next);
  }

  function setupVideoChapters() {
    const video = document.querySelector('[data-demo-video]');
    const chapterButtons = Array.from(document.querySelectorAll('[data-video-jump]'));
    if (!video || chapterButtons.length === 0) return;

    const chapters = chapterButtons.map((btn) => ({
      btn,
      start: Number(btn.getAttribute('data-video-jump') || '0'),
    })).sort((a, b) => a.start - b.start);

    function highlightCurrentChapter() {
      const t = Number.isFinite(video.currentTime) ? video.currentTime : 0;
      let active = chapters[0];
      for (const item of chapters) {
        if (t + 0.15 >= item.start) active = item;
      }
      for (const item of chapters) {
        const isCurrent = item === active;
        item.btn.classList.toggle('is-active', isCurrent);
        item.btn.setAttribute('aria-current', isCurrent ? 'true' : 'false');
      }
    }

    chapterButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = Number(btn.getAttribute('data-video-jump') || '0');
        if (!Number.isFinite(target)) return;
        const seekAndPlay = () => {
          video.currentTime = target;
          highlightCurrentChapter();
          const playPromise = video.play();
          if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(() => {});
          }
        };
        if (video.readyState >= 1) {
          seekAndPlay();
        } else {
          video.addEventListener('loadedmetadata', seekAndPlay, { once: true });
          video.load();
        }
      });
    });

    video.addEventListener('timeupdate', highlightCurrentChapter);
    video.addEventListener('seeked', highlightCurrentChapter);
    highlightCurrentChapter();
  }

  function setupCopyButtons() {
    document.querySelectorAll('[data-copy-target]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const targetId = btn.getAttribute('data-copy-target');
        const source = targetId ? document.getElementById(targetId) : null;
        if (!source) return;
        const text = (source.textContent || '').trim();
        if (!text) return;
        const original = btn.textContent;
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            btn.textContent = 'Copied';
            btn.setAttribute('data-copied', 'true');
          } else {
            btn.textContent = 'Select text manually';
          }
        } catch {
          btn.textContent = 'Select text manually';
        }
        window.setTimeout(() => {
          btn.textContent = original;
          btn.removeAttribute('data-copied');
        }, 1600);
      });
    });
  }

  function init() {
    document.documentElement.setAttribute('data-js-ready', 'true');
    const initialAppearance = readPref(APPEARANCE_KEY, 'azure-dark', ['azure-dark', 'azure-light']);
    const initialProse = readPref(PROSE_KEY, 'classic', ['classic', 'xianxia']);

    applyAppearance(initialAppearance);
    applyProse(initialProse);

    document.querySelectorAll('[data-toggle-appearance]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const current = document.documentElement.getAttribute('data-appearance');
        applyAppearance(current === 'azure-light' ? 'azure-dark' : 'azure-light');
      });
    });

    document.querySelectorAll('[data-toggle-prose]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const current = document.documentElement.getAttribute('data-prose');
        applyProse(current === 'xianxia' ? 'classic' : 'xianxia');
      });
    });

    setupVideoChapters();
    setupCopyButtons();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
