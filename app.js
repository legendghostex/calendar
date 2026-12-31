'use strict';

(() => {
  const STORAGE_KEY = 'calendar-tracker.v1';
  const APP_ID = 'calendar-tracker';

  const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
    'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
    'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const WEEKDAYS = ['воскресенье', 'понедельник', 'вторник', 'среда',
    'четверг', 'пятница', 'суббота'];
  const STATES = ['', 'лёгкое', 'среднее', 'мясо', '2007в'];

  const $ = (id) => document.getElementById(id);

  /* ================= Даты (только местное время) ================= */

  const pad = (n) => String(n).padStart(2, '0');

  // Ключ дня вида 2026-12-30 из местных года, месяца и числа.
  // toISOString() не используется: он переводит дату в UTC.
  const keyOf = (date) =>
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

  // Порядковый номер календарного дня. Date.UTC здесь только для арифметики
  // над уже местными числами: так переход на летнее время не даёт «23 часа».
  const dayNumber = (key) => {
    const [y, m, d] = key.split('-').map(Number);
    return Date.UTC(y, m - 1, d) / 86400000;
  };

  const keyFromNumber = (n) => {
    const d = new Date(n * 86400000);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  };

  const dateFromKey = (key) => {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d);
  };

  const plural = (n, one, few, many) => {
    const d = n % 10;
    const h = n % 100;
    if (d === 1 && h !== 11) return one;
    if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return few;
    return many;
  };

  const days = (n) => `${n} ${plural(n, 'день', 'дня', 'дней')}`;

  /* ================= Данные ================= */

  const isMarked = (entry) => Boolean(entry && (entry.beer || entry.hash));

  // Приводит запись к правильному виду; пустая запись → null.
  function cleanEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const entry = {};
    if (raw.beer === true) entry.beer = true;
    if (raw.hash === true) entry.hash = true;
    if (isMarked(entry) && [1, 2, 3, 4].includes(raw.state)) entry.state = raw.state;
    if (typeof raw.note === 'string' && raw.note.trim()) entry.note = raw.note;
    return Object.keys(entry).length ? entry : null;
  }

  function cleanDays(raw) {
    const result = {};
    for (const [key, value] of Object.entries(raw)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || keyFromNumber(dayNumber(key)) !== key) continue;
      const entry = cleanEntry(value);
      if (entry) result[key] = entry;
    }
    return result;
  }

  function load() {
    let text = null;
    try {
      text = localStorage.getItem(STORAGE_KEY);
      if (!text) return {};
      return cleanDays(JSON.parse(text).days);
    } catch (error) {
      // Повреждённые данные не затираем: откладываем копию в сторону.
      try { if (text) localStorage.setItem(`${STORAGE_KEY}.broken`, text); } catch (_) {}
      return {};
    }
  }

  let data = load();

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, days: data }));
    } catch (error) {
      toast('Не удалось сохранить: нет места или хранилище отключено');
    }
  }

  function update(key, change) {
    const entry = cleanEntry(change({ ...data[key] }));
    if (entry) data[key] = entry;
    else delete data[key];
    save();
    render();
  }

  /* ================= Подсчёты ================= */

  const markedKeys = (today) =>
    Object.keys(data).filter((key) => key <= today && isMarked(data[key])).sort();

  function sinceText(today) {
    const keys = markedKeys(today);
    const parts = [];
    for (const [field, name, genitive] of [['beer', 'Пиво', 'пива'], ['hash', 'Гашиш', 'гашиша']]) {
      const last = keys.filter((key) => data[key][field]).pop();
      if (!last) continue;
      const diff = dayNumber(today) - dayNumber(last);
      parts.push(diff === 0
        ? { type: field, value: 'сегодня', caption: name.toLowerCase() }
        : { type: field, value: days(diff), count: diff, caption: `без ${genitive}` });
    }
    return parts;
  }

  // Чистый день: не в будущем, не раньше самой первой отметки и без отметок.
  function streaks(today) {
    const keys = markedKeys(today);
    if (!keys.length) return { current: 0, record: 0 };
    let record = 0;
    for (let i = 1; i < keys.length; i++) {
      record = Math.max(record, dayNumber(keys[i]) - dayNumber(keys[i - 1]) - 1);
    }
    const current = dayNumber(today) - dayNumber(keys[keys.length - 1]);
    return { current, record: Math.max(record, current) };
  }

  function monthTotals(year, month, today) {
    const first = markedKeys(today)[0];
    const totals = { beer: 0, hash: 0, both: 0, clean: 0 };
    const length = new Date(year, month + 1, 0).getDate();
    for (let d = 1; d <= length; d++) {
      const key = keyOf(new Date(year, month, d));
      if (key > today) break;
      const entry = data[key] || {};
      if (entry.beer) totals.beer++;
      if (entry.hash) totals.hash++;
      if (entry.beer && entry.hash) totals.both++;
      if (first && key >= first && !isMarked(entry)) totals.clean++;
    }
    return totals;
  }

  /* ================= Главный экран ================= */

  let todayKey = keyOf(new Date());
  let view = { year: new Date().getFullYear(), month: new Date().getMonth() };

  const grid = $('grid');

  function render() {
    const today = dateFromKey(todayKey);
    $('today-title').textContent = `${today.getDate()} ${MONTHS_GEN[today.getMonth()]}`;
    $('today-sub').textContent = `${WEEKDAYS[today.getDay()]} · ${today.getFullYear()}`;

    const since = sinceText(todayKey);
    $('since').hidden = !since.length;
    $('since').replaceChildren(...since.map(({ type, value, count, caption }) => {
      const card = document.createElement('p');
      card.className = `since-card ${type}`;
      const big = document.createElement('b');
      big.textContent = value;
      if (count) big.dataset.days = count;
      const small = document.createElement('span');
      small.textContent = caption;
      card.append(big, small);
      return card;
    }));

    const { year, month } = view;
    $('month-title').textContent = `${MONTHS[month]} ${year}`;
    $('go-today').hidden = year === today.getFullYear() && month === today.getMonth();

    renderGrid();

    const totals = monthTotals(year, month, todayKey);
    for (const name of ['beer', 'hash', 'both', 'clean']) $(`stat-${name}`).textContent = totals[name];

    const streak = streaks(todayKey);
    $('streak-current').textContent = days(streak.current);
    $('streak-record').textContent = days(streak.record);
  }

  function renderGrid() {
    const { year, month } = view;
    const length = new Date(year, month + 1, 0).getDate();
    const offset = (new Date(year, month, 1).getDay() + 6) % 7; // неделя с понедельника
    const cells = [];

    for (let d = 1; d <= length; d++) {
      const key = keyOf(new Date(year, month, d));
      const future = key > todayKey;
      const entry = (!future && data[key]) || {};

      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'day';
      cell.dataset.key = key;
      if (d === 1) cell.style.gridColumnStart = offset + 1;
      if (entry.beer) cell.classList.add('beer');
      if (entry.hash) cell.classList.add('hash');
      if (future) cell.classList.add('future');
      if (key === todayKey) cell.classList.add('today');

      const number = document.createElement('span');
      number.textContent = d;
      const dots = document.createElement('span');
      dots.className = 'dots';
      for (let i = 0; i < (entry.state || 0); i++) dots.append(document.createElement('i'));
      cell.append(number, dots);

      const label = [`${d} ${MONTHS_GEN[month]}`];
      if (entry.beer) label.push('пиво');
      if (entry.hash) label.push('гашиш');
      if (entry.state) label.push(STATES[entry.state]);
      cell.setAttribute('aria-label', label.join(', '));

      cells.push(cell);
    }
    grid.replaceChildren(...cells);
  }

  /* ================= Анимации ================= */

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  // Волна: дни появляются по диагонали в сторону перелистывания.
  function animateGrid(direction) {
    const offset = (new Date(view.year, view.month, 1).getDay() + 6) % 7;
    [...grid.children].forEach((cell, i) => {
      const column = (offset + i) % 7;
      const row = Math.floor((offset + i) / 7);
      cell.style.animationDelay = `${((direction > 0 ? column : 6 - column) + row) * 30}ms`;
      cell.classList.add('wave');
    });
  }

  // Пружинка и неоновое кольцо на дне, где появилась новая отметка.
  function celebrate(key, type) {
    const cell = grid.querySelector(`[data-key="${key}"]`);
    if (!cell || reducedMotion.matches) return;
    const ring = document.createElement('i');
    ring.className = `ring ${type}`;
    cell.append(ring);
    cell.classList.add('pop');
    setTimeout(() => {
      ring.remove();
      cell.classList.remove('pop');
    }, 900);
  }

  // Счётчик «дней без» набегает от нуля.
  function countUp() {
    if (reducedMotion.matches) return;
    for (const element of $('since').querySelectorAll('b[data-days]')) {
      const total = Number(element.dataset.days);
      let start = null;
      const step = (time) => {
        if (start === null) start = time;
        const progress = Math.min(1, (time - start) / 700);
        element.textContent = days(Math.round(total * (1 - (1 - progress) ** 3)));
        if (progress < 1 && element.isConnected) requestAnimationFrame(step);
      };
      element.textContent = days(0);
      requestAnimationFrame(step);
    }
  }

  grid.addEventListener('animationend', (event) => {
    if (event.animationName !== 'rise') return;
    event.target.classList.remove('wave');
    event.target.style.animationDelay = '';
  });

  function shiftMonth(delta) {
    const date = new Date(view.year, view.month + delta, 1);
    view = { year: date.getFullYear(), month: date.getMonth() };
    render();
    animateGrid(delta);
  }

  $('prev').addEventListener('click', () => shiftMonth(-1));
  $('next').addEventListener('click', () => shiftMonth(1));

  $('go-today').addEventListener('click', () => {
    const today = dateFromKey(todayKey);
    const direction = today > new Date(view.year, view.month, 1) ? 1 : -1;
    view = { year: today.getFullYear(), month: today.getMonth() };
    render();
    animateGrid(direction);
  });

  /* ---------- Свайп ---------- */

  let swipeStart = null;
  let swiped = false;
  const calendar = $('calendar');

  calendar.addEventListener('touchstart', (event) => {
    swiped = false;
    const t = event.touches[0];
    swipeStart = event.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
  }, { passive: true });

  calendar.addEventListener('touchend', (event) => {
    if (!swipeStart) return;
    const t = event.changedTouches[0];
    const dx = t.clientX - swipeStart.x;
    const dy = t.clientY - swipeStart.y;
    swipeStart = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      swiped = true;
      shiftMonth(dx < 0 ? 1 : -1);
    }
  }, { passive: true });

  calendar.addEventListener('touchcancel', () => { swipeStart = null; }, { passive: true });

  grid.addEventListener('click', (event) => {
    const cell = event.target.closest('.day');
    if (cell && !swiped) openDay(cell.dataset.key);
  });

  /* ================= Панели ================= */

  const dayLayer = $('day-layer');
  const menuLayer = $('menu-layer');
  let openedAt = 0;

  function openLayer(layer) {
    openedAt = Date.now();
    layer.querySelector('.sheet').scrollTop = 0;
    layer.classList.add('open');
    document.body.classList.add('locked');
  }

  function closeLayer(layer) {
    // панель закрывает календарь, поэтому эффект играем после её ухода
    if (layer === dayLayer && layer.classList.contains('open')) {
      const key = selected;
      const entry = data[key] || {};
      const added = ['hash', 'beer'].find((field) => entry[field] && !marksAtOpen[field]);
      if (added) setTimeout(() => celebrate(key, added), 250);
    }
    if (document.activeElement && layer.contains(document.activeElement)) document.activeElement.blur();
    layer.classList.remove('open', 'keyboard');
    layer.style.cssText = '';
    document.body.classList.remove('locked');
  }

  for (const layer of [dayLayer, menuLayer]) {
    layer.addEventListener('click', (event) => {
      const close = event.target.closest('[data-close]');
      if (!close) return;
      // защита от случайного «клика» сразу после долгого нажатия
      if (close.classList.contains('backdrop') && Date.now() - openedAt < 400) return;
      closeLayer(layer);
    });

    // закрытие свайпом вниз за верхнюю часть панели
    const head = layer.querySelector('.sheet-head');
    let startY = null;
    head.addEventListener('touchstart', (e) => { startY = e.touches[0].clientY; }, { passive: true });
    head.addEventListener('touchend', (e) => {
      if (startY !== null && e.changedTouches[0].clientY - startY > 60) closeLayer(layer);
      startY = null;
    }, { passive: true });
  }

  /* ================= Панель дня ================= */

  let selected = null;
  let marksAtOpen = {};
  const note = $('note');
  const markButtons = [...dayLayer.querySelectorAll('[data-mark]')];
  const stateButtons = [...dayLayer.querySelectorAll('[data-state]')];

  function renderDay() {
    const future = selected > todayKey;
    const entry = data[selected] || {};
    for (const button of markButtons) {
      button.disabled = future;
      button.setAttribute('aria-pressed', String(!future && Boolean(entry[button.dataset.mark])));
    }
    for (const button of stateButtons) {
      button.setAttribute('aria-pressed', String(entry.state === Number(button.dataset.state)));
    }
    $('future-hint').hidden = !future;
    $('state-wrap').classList.toggle('open', !future && isMarked(entry));
  }

  function openDay(key) {
    selected = key;
    marksAtOpen = { ...data[key] };
    const date = dateFromKey(key);
    const otherYear = date.getFullYear() !== dateFromKey(todayKey).getFullYear();
    $('day-title').textContent =
      `${date.getDate()} ${MONTHS_GEN[date.getMonth()]}${otherYear ? ` ${date.getFullYear()}` : ''}, ${WEEKDAYS[date.getDay()]}`;
    note.value = (data[key] && data[key].note) || '';
    for (const button of markButtons) button.classList.remove('pop');
    renderDay();
    openLayer(dayLayer);
  }

  for (const button of markButtons) {
    button.addEventListener('click', () => {
      if (selected > todayKey) return;
      const field = button.dataset.mark;
      // если сняты обе отметки, cleanEntry уберёт состояние и оставит заметку
      update(selected, (entry) => ({ ...entry, [field]: !entry[field] }));
      renderDay();
      button.classList.remove('pop');
      if (button.getAttribute('aria-pressed') === 'true') {
        void button.offsetWidth; // перезапуск анимации
        button.classList.add('pop');
      }
    });
  }

  for (const button of stateButtons) {
    button.addEventListener('click', () => {
      const value = Number(button.dataset.state);
      update(selected, (entry) => ({ ...entry, state: entry.state === value ? 0 : value }));
      renderDay();
    });
  }

  note.addEventListener('input', () => {
    update(selected, (entry) => ({ ...entry, note: note.value }));
  });

  /* ---------- Клавиатура iOS ---------- */

  // Клавиатура не меняет размер страницы, а только видимую область.
  // Поэтому подгоняем слой с панелью под visualViewport.
  const viewport = window.visualViewport;

  function fitKeyboard() {
    if (!viewport) return;
    const covered = document.documentElement.clientHeight - viewport.height;
    if (document.activeElement === note && covered > 120) {
      dayLayer.classList.add('keyboard');
      dayLayer.style.top = `${viewport.offsetTop}px`;
      dayLayer.style.height = `${viewport.height}px`;
      dayLayer.style.bottom = 'auto';
      const sheet = $('day-sheet');
      sheet.scrollTop = sheet.scrollHeight;
    } else {
      dayLayer.classList.remove('keyboard');
      dayLayer.style.cssText = '';
    }
  }

  if (viewport) {
    viewport.addEventListener('resize', fitKeyboard);
    viewport.addEventListener('scroll', fitKeyboard);
  }
  note.addEventListener('focus', () => setTimeout(fitKeyboard, 300));
  note.addEventListener('blur', () => setTimeout(() => {
    fitKeyboard();
    window.scrollTo(0, window.scrollY); // iOS иногда оставляет страницу смещённой
  }, 100));

  /* ================= Меню: долгое нажатие на дату ================= */

  const header = $('header');
  let pressTimer = null;
  let pressPoint = null;

  function cancelPress() {
    clearTimeout(pressTimer);
    header.classList.remove('pressing');
  }

  header.addEventListener('pointerdown', (event) => {
    cancelPress();
    pressPoint = { x: event.clientX, y: event.clientY };
    header.classList.add('pressing');
    pressTimer = setTimeout(() => {
      cancelPress();
      showConfirm(null);
      openLayer(menuLayer);
    }, 550);
  });
  header.addEventListener('pointermove', (event) => {
    if (pressPoint && Math.hypot(event.clientX - pressPoint.x, event.clientY - pressPoint.y) > 12) cancelPress();
  });
  for (const name of ['pointerup', 'pointercancel', 'pointerleave']) {
    header.addEventListener(name, cancelPress);
  }
  header.addEventListener('contextmenu', (event) => event.preventDefault());

  /* ---------- Экспорт ---------- */

  function download(file) {
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  $('export').addEventListener('click', async () => {
    const json = JSON.stringify({ app: APP_ID, version: 1, exported: todayKey, days: data }, null, 2);
    const file = new File([json], `calendar-${todayKey}.json`, { type: 'application/json' });
    // На iPhone удобнее системное меню «Поделиться» → «Сохранить в Файлы».
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
      } catch (error) {
        if (error.name !== 'AbortError') download(file);
      }
    } else {
      download(file);
    }
  });

  /* ---------- Импорт ---------- */

  const fileInput = $('file');
  let pending = null;

  function showConfirm(imported) {
    pending = imported;
    $('menu-main').hidden = Boolean(imported);
    $('menu-confirm').hidden = !imported;
    if (!imported) return;
    const count = Object.keys(imported).length;
    $('confirm-text').textContent =
      `В файле ${count} ${plural(count, 'запись', 'записи', 'записей')}. ` +
      'Все текущие данные на этом устройстве будут заменены.';
  }

  $('import').addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed.app !== APP_ID || !parsed.days || typeof parsed.days !== 'object') throw new Error('format');
      showConfirm(cleanDays(parsed.days));
    } catch (error) {
      toast('Это не похоже на резервную копию календаря');
    }
  });

  $('confirm-yes').addEventListener('click', () => {
    data = pending;
    save();
    render();
    closeLayer(menuLayer);
    toast('Данные восстановлены');
  });

  $('confirm-no').addEventListener('click', () => showConfirm(null));

  /* ================= Уведомление ================= */

  let toastTimer = null;

  function toast(text) {
    const element = $('toast');
    element.textContent = text;
    element.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove('show'), 3000);
  }

  /* ================= Смена суток ================= */

  // Приложение на iPhone может «спать» несколько дней, поэтому проверяем дату.
  function checkDate() {
    const now = keyOf(new Date());
    if (now === todayKey) return;
    const old = dateFromKey(todayKey);
    const wasCurrent = view.year === old.getFullYear() && view.month === old.getMonth();
    todayKey = now;
    if (wasCurrent) {
      const today = dateFromKey(now);
      view = { year: today.getFullYear(), month: today.getMonth() };
    }
    render();
    if (dayLayer.classList.contains('open')) renderDay();
  }

  document.addEventListener('visibilitychange', checkDate);
  window.addEventListener('pageshow', checkDate);
  window.addEventListener('focus', checkDate);
  setInterval(checkDate, 30000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') countUp();
  });

  /* ================= Запуск ================= */

  // iOS игнорирует user-scalable=no в Safari — отключаем щипковый зум вручную.
  document.addEventListener('gesturestart', (event) => event.preventDefault());

  render();
  countUp();

  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    });
  }
})();
