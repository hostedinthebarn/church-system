/* global document, window, fetch, history, location, Intl */
// The office calendar editor's script (LGC-118), served at
// /calendar/edit/client.js. Draws a month or week, and opens a dialog to add,
// see, edit, cancel or delete an event. A change to a repeating event asks
// "this event / this and following / all events" when the server says it can.
(function () {
  'use strict';
  const root = document.querySelector('[data-evo]');
  if (!root) {
    return;
  }
  const S = JSON.parse(root.querySelector('[data-evo-strings]').textContent);
  const groupsNode = root.querySelector('[data-evo-groups]');
  const GROUPS = groupsNode ? JSON.parse(groupsNode.textContent) : [];
  // What this person may do (LGC-173): the office everything; a member-editor
  // or group leader less. The server decides again on every request.
  const canNode = root.querySelector('[data-evo-can]');
  const CAN = canNode
    ? JSON.parse(canNode.textContent)
    : {
      office: true,
      groupNone: true
    };
  const base = root.getAttribute('data-base');
  const csrf = root.getAttribute('data-csrf');
  const locale = root.getAttribute('data-locale') || 'en';
  const today = root.getAttribute('data-today');
  const grid = root.querySelector('[data-evo-grid]');
  const label = root.querySelector('[data-evo-label]');
  const message = root.querySelector('[data-evo-message]');
  const dialog = root.querySelector('[data-evo-dialog]');

  const params = new URLSearchParams(location.search);
  const state = {
    view: params.get('view') === 'week' ? 'week' : 'month',
    date: /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') || '') ? params.get('date') : today,
    events: []
  };
  let opener = null;

  // ---- dates: 'YYYY-MM-DD' strings, worked on at noon UTC ------------------
  const toDate = s => new Date(`${s}T12:00:00Z`);
  const iso = d => d.toISOString().slice(0, 10);
  const addDays = (s, n) => {
    const d = toDate(s);
    d.setUTCDate(d.getUTCDate() + n);
    return iso(d);
  };
  const addMonths = (s, n) => {
    const d = toDate(s);
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + n);
    return iso(d);
  };
  const weekStart = s => addDays(s, -toDate(s).getUTCDay());
  const fmt = (s, opts) => new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC',
    ...opts
  }).format(toDate(s));
  const weekdayName = s => fmt(s, { weekday: 'long' });
  const timeText = hhmm => {
    if (!hhmm) {
      return '';
    }
    const [ h, m ] = hhmm.split(':').map(Number);
    return new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      hour: 'numeric',
      minute: '2-digit'
    }).format(new Date(Date.UTC(2000, 0, 1, h, m)));
  };
  const t = (key, data) => String(S[key] || key).replace(/\{\{\s*(\w+)\s*\}\}/g, (all, name) => (data && name in data ? data[name] : ''));
  const nthText = s => {
    const n = Math.ceil(toDate(s).getUTCDate() / 7);
    return t(n >= 5 ? 'evoNthLast' : `evoNth${n}`);
  };
  const repeatText = (pattern, s) => (pattern === 'nth-weekday'
    ? t('evoRepeatMonthly', {
      nth: nthText(s),
      day: weekdayName(s)
    })
    : t('evoRepeatWeekly', { day: weekdayName(s) }));

  // ---- talking to the server ----------------------------------------------
  function token() {
    const m = document.cookie.split('; ').filter(c => c.indexOf(`${csrf}=`) === 0)[0];
    return m ? decodeURIComponent(m.split('=')[1]) : '';
  }
  async function call(pathName, payload) {
    const r = await fetch(base + pathName, {
      method: payload ? 'POST' : 'GET',
      credentials: 'same-origin',
      headers: payload
        ? {
          'Content-Type': 'application/json',
          'X-XSRF-TOKEN': token()
        }
        : {},
      body: payload ? JSON.stringify(payload) : undefined
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const error = new Error(j.message || String(r.status));
      error.field = j.field;
      throw error;
    }
    return j;
  }
  let sayTimer = null;
  const say = (text, { sticky = false } = {}) => {
    message.textContent = text;
    window.clearTimeout(sayTimer);
    if (!sticky) {
      sayTimer = window.setTimeout(() => {
        message.textContent = '';
      }, 5000);
    }
  };

  // ---- the calendar -------------------------------------------------------
  function bounds() {
    if (state.view === 'week') {
      const from = weekStart(state.date);
      return {
        from,
        to: addDays(from, 6)
      };
    }
    const first = `${state.date.slice(0, 7)}-01`;
    const from = weekStart(first);
    const lastOfMonth = addDays(addMonths(first, 1), -1);
    return {
      from,
      to: addDays(weekStart(lastOfMonth), 6)
    };
  }
  async function load() {
    const { from, to } = bounds();
    history.replaceState(null, '', `${base}?view=${state.view}&date=${state.date}`);
    root.querySelectorAll('[data-evo-view]').forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute('data-evo-view') === state.view)));
    label.textContent = state.view === 'month'
      ? fmt(state.date, {
        month: 'long',
        year: 'numeric'
      })
      : `${fmt(from, {
        month: 'short',
        day: 'numeric'
      })} – ${fmt(to, {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
      })}`;
    grid.setAttribute('aria-busy', 'true');
    try {
      state.events = (await call(`/range?from=${from}&to=${to}`)).events;
      draw(from, to);
    } catch (error) {
      say(`${t('evoFailed')} ${error.message}`, { sticky: true });
    }
    grid.removeAttribute('aria-busy');
  }
  function onDay(day) {
    return state.events
      .filter(e => e.startDate <= day && e.endDate >= day)
      .sort((a, b) => (a.allDay === b.allDay ? (a.startTime < b.startTime ? -1 : 1) : (a.allDay ? -1 : 1)));
  }
  function el(tag, attrs, ...kids) {
    const node = document.createElement(tag);
    for (const [ k, v ] of Object.entries(attrs || {})) {
      if (v === false || v === null || v === undefined) {
        continue;
      }
      if (k === 'class') {
        node.className = v;
      } else if (k === 'text') {
        node.textContent = v;
      } else if (k.startsWith('on')) {
        node.addEventListener(k.slice(2), v);
      } else {
        node.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids) {
      if (kid) {
        node.append(kid);
      }
    }
    return node;
  }
  function chip(e) {
    const cls = [ 'evo-chip' ];
    if (e.status === 'cancelled') {
      cls.push('is-cancelled');
    }
    if (!e.published) {
      cls.push('is-draft');
    }
    if (!e.publicEvent) {
      cls.push('is-members');
    }
    if (e.allDay) {
      cls.push('is-allday');
    }
    const extra = [];
    if (e.status === 'cancelled') {
      extra.push(t('evoCancelled'));
    }
    if (e.status === 'postponed') {
      extra.push(t('evoPostponed'));
    }
    if (!e.published) {
      extra.push(t('evoDraft'));
    }
    if (!e.publicEvent) {
      extra.push(t('evoMembersTag'));
    }
    return el('button', {
      type: 'button',
      class: cls.join(' '),
      'data-evo-event': e.id,
      onclick: ev => {
        opener = ev.currentTarget;
        showEvent(e);
      }
    },
    e.allDay
      ? null
      : el('span', {
        class: 'evo-time',
        text: timeText(e.startTime)
      }),
    el('span', {
      class: 'evo-name',
      text: e.title
    }),
    extra.length
      ? el('span', {
        class: 'visually-hidden',
        text: ` (${extra.join(', ')})`
      })
      : null);
  }
  function addButton(day, text) {
    return el('button', {
      type: 'button',
      class: 'evo-add',
      'aria-label': t('evoAddOn', { date: fmt(day, { dateStyle: 'full' }) }),
      onclick: ev => {
        opener = ev.currentTarget;
        showForm(null, day);
      }
    }, el('span', {
      'aria-hidden': 'true',
      text
    }));
  }
  function draw(from, to) {
    grid.textContent = '';
    grid.className = `evo-grid is-${state.view}`;
    const heads = el('div', {
      class: 'evo-heads',
      'aria-hidden': 'true'
    });
    for (let i = 0; i < 7; i++) {
      const day = addDays(from, i);
      heads.append(el('div', {
        class: 'evo-headday',
        text: state.view === 'week'
          ? `${fmt(day, { weekday: 'short' })} ${fmt(day, { day: 'numeric' })}`
          : fmt(day, { weekday: 'short' })
      }));
    }
    grid.append(heads);
    const list = el('ol', { class: 'evo-days' });
    const max = state.view === 'month' ? 4 : 99;
    for (let day = from; day <= to; day = addDays(day, 1)) {
      const events = onDay(day);
      const cls = [ 'evo-day' ];
      if (day === today) {
        cls.push('is-today');
      }
      if (state.view === 'month' && day.slice(0, 7) !== state.date.slice(0, 7)) {
        cls.push('is-other');
      }
      const items = el('ul', { class: 'evo-events' });
      events.slice(0, max).forEach(e => items.append(el('li', null, chip(e))));
      const more = events.length > max
        ? el('button', {
          type: 'button',
          class: 'evo-more',
          text: t('evoMoreCount', { count: events.length - max }),
          onclick: () => {
            state.view = 'week';
            state.date = day;
            load();
          }
        })
        : null;
      list.append(el('li', {
        class: cls.join(' '),
        'data-day': day
      },
      el('div', { class: 'evo-dayhead' },
        el('h3', {
          class: 'evo-daynum',
          'aria-label': fmt(day, { dateStyle: 'full' }),
          text: state.view === 'week'
            ? fmt(day, {
              weekday: 'short',
              day: 'numeric'
            })
            : fmt(day, { day: 'numeric' })
        }),
        addButton(day, '+')),
      items,
      more));
    }
    grid.append(list);
  }

  // ---- dialogs ------------------------------------------------------------
  function open(title, ...body) {
    dialog.textContent = '';
    dialog.append(el('h2', {
      id: 'evo-dialog-title',
      text: title
    }), ...body.filter(Boolean));
    if (!dialog.open) {
      dialog.showModal();
    }
    const first = dialog.querySelector('[autofocus], input, select, textarea, button');
    if (first) {
      first.focus();
    }
  }
  function close() {
    if (dialog.open) {
      dialog.close();
    }
  }
  dialog.addEventListener('close', () => {
    if (opener && document.contains(opener)) {
      opener.focus();
    }
  });
  dialog.addEventListener('click', ev => {
    if (ev.target === dialog) {
      close();
    }
  });

  function whenText(e) {
    const days = e.endDate > e.startDate
      ? `${fmt(e.startDate, { dateStyle: 'full' })} – ${fmt(e.endDate, { dateStyle: 'full' })}`
      : fmt(e.startDate, { dateStyle: 'full' });
    return e.allDay ? `${days}, ${t('evoAllDay')}` : `${days}, ${timeText(e.startTime)} – ${timeText(e.endTime)}`;
  }

  function showEvent(e) {
    const facts = el('dl', { class: 'evo-facts' });
    const fact = (k, v) => {
      if (v) {
        facts.append(el('dt', { text: k }), el('dd', { text: v }));
      }
    };
    fact(t('evoDate'), whenText(e));
    fact(t('evoPlace'), e.place);
    fact(t('evoRepeats'), e.series && e.repeat ? repeatText(e.repeat.pattern, e.startDate) : '');
    fact(t('evoWhoSees'), e.publicEvent ? t('evoPublic') : t('evoMembers'));
    fact(t('evoForGroup'), e.groupName);
    fact(t('evoNotifyLast'), e.lastNotice ? sentText(e.lastNotice) : '');
    const flags = [];
    if (e.status === 'cancelled') {
      flags.push(t('evoCancelled'));
    }
    if (e.status === 'changed') {
      flags.push(t('evoChanged'));
    }
    if (e.status === 'postponed') {
      flags.push(t('evoPostponed'));
    }
    if (!e.published) {
      flags.push(t('evoDraft'));
    }
    const may = e.can || {
      edit: true,
      cancel: true,
      remove: true,
      notify: true
    };
    const actions = el('div', { class: 'evo-buttons' },
      may.edit
        ? el('button', {
          type: 'button',
          class: 'btn',
          text: t('evoEdit'),
          onclick: () => showForm(e)
        })
        : null,
      !e.published && may.edit
        ? el('button', {
          type: 'button',
          class: 'btn',
          text: t('evoPublish'),
          onclick: () => act('/publish', { id: e.id })
        })
        : null,
      e.forGroup && e.groupName && may.notify
        ? el('button', {
          type: 'button',
          class: 'btn',
          text: t('evoNotify', { group: e.groupName }),
          'data-evo-notify': true,
          onclick: () => showNotify(e)
        })
        : null,
      may.cancel
        ? el('button', {
          type: 'button',
          class: 'btn ghost',
          text: e.status === 'cancelled' ? t('evoRestore') : t('evoCancelEvent'),
          onclick: () => withScope(e, 'evoScopeTitleCancel', '/status', {
            id: e.id,
            status: e.status === 'cancelled' ? 'scheduled' : 'cancelled'
          })
        })
        : null,
      may.remove
        ? el('button', {
          type: 'button',
          class: 'btn ghost danger',
          text: t('evoDelete'),
          onclick: () => confirmDelete(e)
        })
        : null,
      el('button', {
        type: 'button',
        class: 'btn ghost',
        text: t('evoClose'),
        onclick: close
      }));
    if (e.rsvp) {
      fact(t('evoRsvp'), t('evoRsvpInEmail'));
    }
    const details = el('div', { class: 'evo-panel' },
      facts,
      e.description
        ? el('p', {
          class: 'evo-desc',
          text: e.description
        })
        : null);
    open(e.title,
      flags.length
        ? el('p', {
          class: 'evo-flags',
          text: flags.join(' · ')
        })
        : null,
      e.rsvp ? tabs(e, details) : details,
      actions);
  }

  // Details and RSVPs, as tabs (LGC-123): the organiser sees who is coming and
  // how many, to cater for.
  function tabs(e, details) {
    const rsvpPanel = el('div', {
      class: 'evo-panel',
      id: 'evo-panel-rsvps',
      role: 'tabpanel',
      'aria-labelledby': 'evo-tab-rsvps',
      tabindex: '0'
    });
    details.id = 'evo-panel-details';
    details.setAttribute('role', 'tabpanel');
    details.setAttribute('aria-labelledby', 'evo-tab-details');
    rsvpPanel.hidden = true;
    let loaded = false;
    const tabButton = (key, panel) => el('button', {
      type: 'button',
      role: 'tab',
      id: `evo-tab-${key}`,
      'aria-controls': panel.id,
      text: key === 'details' ? t('evoTabDetails') : t('evoTabRsvps')
    });
    const list = [ tabButton('details', details), tabButton('rsvps', rsvpPanel) ];
    const panels = [ details, rsvpPanel ];
    const select = (i, focus) => {
      list.forEach((b, j) => {
        b.setAttribute('aria-selected', String(i === j));
        b.tabIndex = i === j ? 0 : -1;
        panels[j].hidden = i !== j;
      });
      if (focus) {
        list[i].focus();
      }
      if (i === 1 && !loaded) {
        loaded = true;
        loadRsvps(e, rsvpPanel);
      }
    };
    list.forEach((b, i) => {
      b.addEventListener('click', () => select(i, false));
      b.addEventListener('keydown', ev => {
        if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
          ev.preventDefault();
          select((i + 1) % 2, true);
        }
      });
    });
    select(0, false);
    return el('div', { class: 'evo-tabs' },
      el('div', {
        role: 'tablist',
        class: 'evo-tablist',
        'aria-label': e.title
      }, ...list),
      details,
      rsvpPanel);
  }

  async function loadRsvps(e, panel) {
    panel.textContent = t('evoLoading');
    try {
      const r = await call(`/rsvps?id=${encodeURIComponent(e.id)}`);
      panel.textContent = '';
      if (r.slots && r.slots.length) {
        panel.append(slotsSection(e, r, panel));
      }
      if (!r.list.length) {
        panel.append(el('p', { text: t('evoRsvpNone') }));
        return;
      }
      panel.append(el('p', {
        class: 'evo-rsvp-totals',
        text: t('evoRsvpTotals', {
          people: r.people,
          coming: r.coming,
          notComing: r.notComing,
          waiting: r.waiting
        })
      }));
      const answerText = a => ({
        yes: t('evoRsvpYes'),
        no: t('evoRsvpNo')
      }[a] || t('evoRsvpNoAnswer'));
      const body = el('tbody', null, ...r.list.map(row => el('tr', { class: `is-${row.answer}` },
        el('th', {
          scope: 'row',
          text: row.name
        }),
        el('td', { text: answerText(row.answer) }),
        el('td', { text: row.answer === 'yes' ? String(row.count) : '' }),
        el('td', { text: row.note }))));
      panel.append(el('table', { class: 'evo-rsvp-table' },
        el('thead', null, el('tr', null,
          el('th', {
            scope: 'col',
            text: t('evoRsvpName')
          }),
          el('th', {
            scope: 'col',
            text: t('evoRsvpAnswer')
          }),
          el('th', {
            scope: 'col',
            text: t('evoRsvpCount')
          }),
          el('th', {
            scope: 'col',
            text: t('evoRsvpNote')
          }))),
        body));
    } catch (error) {
      panel.textContent = `${t('evoFailed')} ${error.message}`;
    }
  }

  // LGC-174: each slot with its names, the offers when it was full, and the
  // organiser's buttons: remove, move to a slot, a paper sign-up (office), and
  // the printable sheet.
  function slotsSection(e, r, panel) {
    const reload = () => loadRsvps(e, panel);
    const slotAct = async payload => {
      try {
        await call('/slot', {
          id: e.id,
          ...payload
        });
        say(t('evoSaved'));
        reload();
      } catch (error) {
        say(`${t('evoFailed')} ${error.message}`, { sticky: true });
      }
    };
    const person = (entry, slot) => {
      const others = r.slots.filter(other => other.id !== slot.id);
      const move = others.length
        ? el('select', { 'aria-label': t('evoSlotMoveTo', { name: entry.name }) },
          ...others.map(other => el('option', {
            value: other.id,
            text: other.name
          })))
        : null;
      return el('li', { class: 'evo-slot-person' },
        el('span', { text: entry.name }),
        move,
        move
          ? el('button', {
            type: 'button',
            class: 'btn ghost',
            text: t('evoSlotMove'),
            onclick: () => slotAct({
              action: 'move',
              signupId: entry.id,
              slotId: move.value
            })
          })
          : null,
        el('button', {
          type: 'button',
          class: 'btn ghost',
          text: t('evoSlotRemovePerson', { name: entry.name }),
          onclick: () => slotAct({
            action: 'remove',
            signupId: entry.id
          })
        }));
    };
    const offer = (entry, slot) => el('li', { class: 'evo-slot-person' },
      el('span', { text: entry.name }),
      el('button', {
        type: 'button',
        class: 'btn ghost',
        text: t('evoSlotPromote', { name: entry.name }),
        disabled: slot.open < 1,
        onclick: () => slotAct({
          action: 'move',
          signupId: entry.id,
          slotId: slot.id
        })
      }),
      el('button', {
        type: 'button',
        class: 'btn ghost',
        text: t('evoSlotRemovePerson', { name: entry.name }),
        onclick: () => slotAct({
          action: 'remove',
          signupId: entry.id
        })
      }));
    const blocks = r.slots.map(slot => el('div', { class: 'evo-slot-block' },
      el('h3', { text: `${slot.name}: ${t('evoSlotFilled', {
        filled: slot.count - slot.open,
        count: slot.count
      })}` }),
      slot.filled.length
        ? el('ul', null, ...slot.filled.map(entry => person(entry, slot)))
        : el('p', { text: t('evoSlotNobody') }),
      slot.offered.length ? el('p', { text: t('evoSlotOffered') }) : null,
      slot.offered.length ? el('ul', null, ...slot.offered.map(entry => offer(entry, slot))) : null));
    let paper = null;
    if (r.paper) {
      const who = el('select', { name: 'paperPerson' });
      const where = el('select', { name: 'paperSlot' }, ...r.slots.map(slot => el('option', {
        value: slot.id,
        text: slot.name
      })));
      who.id = 'evo-paper-person';
      where.id = 'evo-paper-slot';
      call('/people').then(j => j.people.forEach(p => who.append(el('option', {
        value: p.id,
        text: p.name
      })))).catch(() => {});
      paper = el('form', {
        class: 'evo-slot-paper',
        onsubmit: ev => {
          ev.preventDefault();
          slotAct({
            action: 'paper',
            personId: who.value,
            slotId: where.value
          });
        }
      },
      el('h3', { text: t('evoSlotPaper') }),
      el('div', { class: 'evo-row' },
        el('div', { class: 'evo-field' }, el('label', {
          for: who.id,
          text: t('evoSlotPaperPerson')
        }), who),
        el('div', { class: 'evo-field' }, el('label', {
          for: where.id,
          text: t('evoSlotPaperSlot')
        }), where)),
      el('button', {
        type: 'submit',
        class: 'btn',
        text: t('evoSlotPaperAdd')
      }));
    }
    return el('div', { class: 'evo-slots' },
      el('h3', { text: t('evoSlots') }),
      ...blocks,
      paper,
      el('p', null, el('a', {
        href: `${base}/sheet?id=${encodeURIComponent(e.id)}`,
        target: '_blank',
        rel: 'noopener',
        text: t('evoSlotSheet')
      })));
  }

  // "Dec 8, 9:40 AM by Casey Office: 12 emailed"
  function sentText(n) {
    const at = new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(new Date(n.at));
    return t('evoNotifySent', {
      count: n.sent,
      at,
      by: n.by || ''
    });
  }

  // Tell the group about the event (LGC-123). Email goes now; text and app
  // notifications are shown, switched off, as coming soon.
  function showNotify(e) {
    const channel = (name, labelText, on, soon) => {
      const box = el('input', {
        type: 'checkbox',
        name,
        id: `evo-ch-${name}`,
        checked: on,
        disabled: soon
      });
      return el('div', { class: 'evo-check' }, box, el('label', {
        for: box.id,
        text: soon ? `${labelText} (${t('evoComingSoon')})` : labelText
      }));
    };
    const preview = el('div', { class: 'evo-preview' },
      el('p', {
        class: 'evo-hint',
        text: t('evoNotifyPreview')
      }),
      el('p', {
        class: 'evo-preview-title',
        text: e.title
      }),
      el('p', { text: whenText(e) }),
      e.place ? el('p', { text: e.place }) : null,
      e.description
        ? el('p', {
          class: 'evo-desc',
          text: e.description
        })
        : null,
      e.moreInfoUrl ? el('p', { text: `${t('evoMoreInfo')}: ${e.moreInfoUrl}` }) : null);
    const sendButton = el('button', {
      type: 'submit',
      class: 'btn',
      text: e.lastNotice ? t('evoNotifyAgain') : t('evoNotifySend')
    });
    const form = el('form', {
      class: 'evo-form',
      novalidate: true,
      onsubmit: async ev => {
        ev.preventDefault();
        sendButton.disabled = true;
        const box = form.querySelector('[data-evo-error]');
        box.textContent = '';
        try {
          const r = await call('/notify', { id: e.id });
          close();
          const done = t('evoNotifyDone', {
            count: r.sent,
            group: r.group
          });
          say(r.refused ? `${done} ${t('evoNotifyRefused', { count: r.refused })}` : done, { sticky: true });
          await load();
        } catch (error) {
          sendButton.disabled = false;
          box.textContent = error.message;
        }
      }
    },
    el('p', { text: t('evoNotifyWho', { group: e.groupName }) }),
    e.lastNotice
      ? el('p', {
        class: 'evo-flags',
        text: `${t('evoNotifyLast')}: ${sentText(e.lastNotice)}`
      })
      : null,
    !e.published
      ? el('p', {
        class: 'evo-flags',
        text: t('evoNotifyDraft')
      })
      : null,
    el('fieldset', { class: 'evo-radios evo-channels' },
      el('legend', { text: t('evoNotifyHow') }),
      channel('email', t('evoNotifyEmail'), true, false),
      channel('text', t('evoNotifyText'), false, true),
      channel('app', t('evoNotifyApp'), false, true)),
    preview,
    el('p', {
      class: 'evo-error',
      'data-evo-error': true,
      role: 'alert'
    }),
    el('div', { class: 'evo-buttons' },
      sendButton,
      el('button', {
        type: 'button',
        class: 'btn ghost',
        text: t('evoCancelForm'),
        onclick: close
      })));
    // Email is the only channel today, so it stays on.
    form.querySelector('[name="email"]').addEventListener('change', ev => {
      ev.target.checked = true;
    });
    open(t('evoNotifyTitle', { group: e.groupName }), form);
  }

  function confirmDelete(e) {
    if (e.series) {
      return withScope(e, 'evoScopeTitleDelete', '/delete', { id: e.id });
    }
    open(t('evoDeleteConfirm', { title: e.title }),
      el('div', { class: 'evo-buttons' },
        el('button', {
          type: 'button',
          class: 'btn danger',
          text: t('evoDelete'),
          onclick: () => act('/delete', {
            id: e.id,
            scope: 'this'
          })
        }),
        el('button', {
          type: 'button',
          class: 'btn ghost',
          text: t('evoCancelForm'),
          onclick: close
        })));
  }

  // Asks "this / following / all" for a repeating event, then sends.
  function withScope(e, titleKey, pathName, payload) {
    if (!e.series) {
      return act(pathName, {
        ...payload,
        scope: 'this'
      });
    }
    return askScope(titleKey, [ 'this', 'following', 'all' ], scope => act(pathName, {
      ...payload,
      scope
    }));
  }
  function askScope(titleKey, scopes, then) {
    const names = {
      this: 'evoScopeThis',
      following: 'evoScopeFollowing',
      all: 'evoScopeAll'
    };
    const fieldset = el('fieldset', { class: 'evo-scopes' },
      el('legend', {
        class: 'visually-hidden',
        text: t(titleKey)
      }));
    scopes.forEach((s, i) => fieldset.append(el('label', null,
      el('input', {
        type: 'radio',
        name: 'evo-scope',
        value: s,
        checked: i === 0
      }),
      ` ${t(names[s])}`)));
    const form = el('form', {
      method: 'dialog',
      onsubmit: ev => {
        ev.preventDefault();
        then(form.querySelector('input[name="evo-scope"]:checked').value);
      }
    }, fieldset, el('div', { class: 'evo-buttons' },
      el('button', {
        type: 'submit',
        class: 'btn',
        text: t('evoOk')
      }),
      el('button', {
        type: 'button',
        class: 'btn ghost',
        text: t('evoCancelForm'),
        onclick: close
      })));
    open(t(titleKey), form);
  }

  async function act(pathName, payload) {
    try {
      const result = await call(pathName, payload);
      if (result.needsScope) {
        return askScope('evoScopeTitleEdit', result.needsScope, scope => act(pathName, {
          ...payload,
          scope
        }));
      }
      close();
      say(t('evoSaved'));
      await load();
    } catch (error) {
      const box = dialog.querySelector('[data-evo-error]');
      if (dialog.open && box) {
        box.textContent = error.message;
        const field = error.field && dialog.querySelector(`[name="${error.field}"]`);
        if (field) {
          field.setAttribute('aria-invalid', 'true');
          field.focus();
        }
      } else {
        close();
        say(`${t('evoFailed')} ${error.message}`);
      }
    }
  }

  // The add and edit form. `e` is null for a new event on `day`.
  function showForm(e, day) {
    const v = e || {
      title: '',
      startDate: day || state.date,
      endDate: day || state.date,
      allDay: false,
      startTime: '10:00',
      endTime: '11:00',
      place: '',
      description: '',
      publicEvent: true,
      regularService: false,
      forGroup: '',
      rsvp: false,
      slots: [],
      announceFrom: ''
    };
    let uid = 0;
    const field = (labelText, input, hint) => {
      uid++;
      input.id = `evo-f${uid}`;
      const hintNode = hint
        ? el('span', {
          class: 'evo-hint',
          id: `evo-h${uid}`,
          text: hint
        })
        : null;
      if (hint) {
        input.setAttribute('aria-describedby', `evo-h${uid}`);
      }
      return el('div', { class: 'evo-field' }, el('label', {
        for: input.id,
        text: labelText
      }), input, hintNode);
    };
    const input = (name, type, value, extra) => el('input', {
      name,
      type,
      value: value || '',
      ...extra
    });
    const title = input('title', 'text', v.title, {
      required: true,
      autofocus: true,
      maxlength: '200'
    });
    const date = input('startDate', 'date', v.startDate, { required: true });
    const allDay = input('allDay', 'checkbox', '', { checked: v.allDay });
    const start = input('startTime', 'time', v.startTime, { step: '300' });
    const end = input('endTime', 'time', v.endTime, { step: '300' });
    const times = el('div', { class: 'evo-row evo-times' }, field(t('evoStart'), start), field(t('evoEnd'), end));
    const place = input('place', 'text', v.place, { maxlength: '200' });
    // Only the groups this person may use. An existing event's own group stays
    // in the list even when it isn't one of theirs, so saving never moves it.
    const choices = GROUPS.some(g => g.id === v.forGroup) || !v.forGroup
      ? GROUPS
      : [ ...GROUPS, {
        id: v.forGroup,
        title: v.groupName || v.forGroup
      } ];
    const forGroup = el('select', { name: 'forGroup' },
      CAN.groupNone || (e && !v.forGroup)
        ? el('option', {
          value: '',
          text: t('evoForGroupNone'),
          selected: !v.forGroup
        })
        : null,
      ...choices.map(g => el('option', {
        value: g.id,
        text: g.title,
        selected: g.id === v.forGroup
      })));
    const rsvp = input('rsvp', 'checkbox', '', { checked: v.rsvp });
    rsvp.id = 'evo-rsvp';
    const rsvpBox = el('div', { class: 'evo-check' }, rsvp, el('label', {
      for: 'evo-rsvp',
      text: t('evoRsvp')
    }), el('span', {
      class: 'evo-hint',
      text: t('evoRsvpHelp')
    }));
    // LGC-174: sign-up slots, a name and how many places each. Adding one
    // turns RSVP on (the server insists too).
    const slotList = el('div', { class: 'evo-slots' });
    const slotRow = slot => {
      uid++;
      const name = input('slotName', 'text', slot.name, { maxlength: '80' });
      const count = input('slotCount', 'number', String(slot.count || 1), {
        min: '1',
        max: '50'
      });
      name.id = `evo-sn${uid}`;
      count.id = `evo-sc${uid}`;
      const row = el('div', {
        class: 'evo-slot-row',
        'data-slot-id': slot.id || ''
      },
      el('div', { class: 'evo-field' }, el('label', {
        for: name.id,
        text: t('evoSlotName')
      }), name),
      el('div', { class: 'evo-field' }, el('label', {
        for: count.id,
        text: t('evoSlotCount')
      }), count),
      el('button', {
        type: 'button',
        class: 'btn ghost',
        text: t('evoSlotRemove'),
        onclick: () => {
          row.remove();
          addSlot.focus();
        }
      }));
      return row;
    };
    (v.slots || []).forEach(slot => slotList.append(slotRow(slot)));
    const addSlot = el('button', {
      type: 'button',
      class: 'btn ghost',
      text: t('evoSlotAdd'),
      onclick: () => {
        const row = slotRow({
          name: '',
          count: 1
        });
        slotList.append(row);
        rsvp.checked = true;
        row.querySelector('input').focus();
      }
    });
    const slotsBox = el('fieldset', { class: 'evo-radios evo-slots-box' },
      el('legend', { text: t('evoSlots') }),
      el('span', {
        class: 'evo-hint',
        text: t('evoSlotsHelp')
      }),
      slotList,
      addSlot);
    const visibility = el('fieldset', { class: 'evo-radios' },
      el('legend', { text: t('evoWhoSees') }),
      el('label', null, el('input', {
        type: 'radio',
        name: 'publicEvent',
        value: 'yes',
        checked: v.publicEvent
      }), ` ${t('evoPublic')}`),
      el('label', null, el('input', {
        type: 'radio',
        name: 'publicEvent',
        value: 'no',
        checked: !v.publicEvent
      }), ` ${t('evoMembers')}`));

    // Repeats: a new event picks from plain words; an existing one shows its rule.
    let repeat = null;
    let ends = null;
    let repeatBox;
    if (!e) {
      repeat = el('select', { name: 'repeat' });
      const fillRepeat = () => {
        const keep = repeat.value || 'none';
        repeat.textContent = '';
        [ [ 'none', t('evoRepeatNone') ], [ 'weekly', repeatText('weekly', date.value) ], [ 'nth-weekday', repeatText('nth-weekday', date.value) ] ]
          .forEach(([ value, text ]) => repeat.append(el('option', {
            value,
            text,
            selected: value === keep
          })));
      };
      fillRepeat();
      date.addEventListener('change', fillRepeat);
      const endsSel = el('select', { name: 'repeatEnds' },
        el('option', {
          value: 'never',
          text: t('evoEndsNever')
        }),
        el('option', {
          value: 'until',
          text: t('evoEndsOn')
        }),
        el('option', {
          value: 'count',
          text: t('evoEndsAfter')
        }));
      const until = input('repeatUntil', 'date', '');
      const count = input('repeatCount', 'number', '10', {
        min: '1',
        max: '520'
      });
      const untilField = field(t('evoEndsOn'), until);
      const countField = field(t('evoEndsAfter'), count);
      ends = el('div', { class: 'evo-row evo-ends' }, field(t('evoEnds'), endsSel), untilField, countField);
      const sync = () => {
        ends.hidden = repeat.value === 'none';
        untilField.hidden = endsSel.value !== 'until';
        countField.hidden = endsSel.value !== 'count';
      };
      repeat.addEventListener('change', sync);
      endsSel.addEventListener('change', sync);
      sync();
      repeatBox = el('div', null, field(t('evoRepeat'), repeat), ends);
    } else if (e.series && e.repeat) {
      repeatBox = el('p', {
        class: 'evo-hint',
        text: `${repeatText(e.repeat.pattern, e.startDate)}. ${t('evoRepeatFixed')}`
      });
    }

    const endDate = input('endDate', 'date', v.endDate > v.startDate ? v.endDate : '');
    const description = el('textarea', {
      name: 'description',
      rows: '3',
      maxlength: '4000'
    });
    description.value = v.description || '';
    // LGC-135: a full web address; the server checks it.
    const moreInfoUrl = input('moreInfoUrl', 'url', v.moreInfoUrl || '', { maxlength: '2000' });
    const regular = input('regularService', 'checkbox', '', { checked: v.regularService });
    // Regular services are the office's; others never see the box.
    const regularBox = CAN.office
      ? el('div', { class: 'evo-check' }, regular, el('label', {
        for: 'evo-regular',
        text: t('evoRegular')
      }), el('span', {
        class: 'evo-hint',
        text: t('evoRegularHelp')
      }))
      : null;
    const announce = input('announceFrom', 'date', v.announceFrom);
    const moreBox = el('div', { class: 'evo-more-box' },
      e && e.series ? null : field(t('evoEndDate'), endDate),
      field(t('evoDescription'), description),
      field(t('evoMoreInfo'), moreInfoUrl, t('evoMoreInfoHelp')),
      field(t('evoAnnounceFrom'), announce, t('evoAnnounceHelp')),
      regularBox);
    regular.id = 'evo-regular';
    const hasMore = Boolean(v.description || v.moreInfoUrl || v.announceFrom || v.regularService || v.endDate > v.startDate);
    moreBox.hidden = !hasMore;
    const toggle = el('button', {
      type: 'button',
      class: 'evo-link',
      'aria-expanded': String(hasMore),
      text: hasMore ? t('evoFewerOptions') : t('evoMoreOptions'),
      onclick: () => {
        moreBox.hidden = !moreBox.hidden;
        toggle.setAttribute('aria-expanded', String(!moreBox.hidden));
        toggle.textContent = moreBox.hidden ? t('evoMoreOptions') : t('evoFewerOptions');
      }
    });
    // A new event for a group is for members unless the office says otherwise.
    if (!e) {
      forGroup.addEventListener('change', () => {
        if (forGroup.value) {
          form.querySelector('input[name="publicEvent"][value="no"]').checked = true;
        }
      });
    }
    const syncTimes = () => {
      times.hidden = allDay.checked;
    };
    allDay.addEventListener('change', syncTimes);
    syncTimes();

    const form = el('form', {
      class: 'evo-form',
      novalidate: true,
      onsubmit: ev => {
        ev.preventDefault();
        form.querySelectorAll('[aria-invalid]').forEach(n => n.removeAttribute('aria-invalid'));
        const event = {
          title: title.value,
          startDate: date.value,
          endDate: endDate.value || date.value,
          allDay: allDay.checked,
          startTime: start.value,
          endTime: end.value,
          place: place.value,
          description: description.value,
          moreInfoUrl: moreInfoUrl.value,
          publicEvent: form.querySelector('input[name="publicEvent"]:checked').value === 'yes',
          regularService: regular.checked,
          forGroup: forGroup.value,
          rsvp: rsvp.checked,
          slots: [ ...slotList.querySelectorAll('.evo-slot-row') ].map(row => ({
            id: row.getAttribute('data-slot-id') || undefined,
            name: row.querySelector('[name="slotName"]').value,
            count: Number(row.querySelector('[name="slotCount"]').value)
          })),
          announceFrom: announce.value
        };
        if (e) {
          act('/update', {
            id: e.id,
            event
          });
        } else {
          act('/create', {
            ...event,
            repeat: repeat.value,
            repeatEnds: form.querySelector('[name="repeatEnds"]').value,
            repeatUntil: form.querySelector('[name="repeatUntil"]').value,
            repeatCount: form.querySelector('[name="repeatCount"]').value
          });
        }
      }
    },
    field(t('evoTitle'), title),
    el('div', { class: 'evo-row' }, field(t('evoDate'), date), el('div', { class: 'evo-check evo-allday' }, allDay, el('label', {
      for: 'evo-allday',
      text: t('evoAllDay')
    }))),
    times,
    field(t('evoPlace'), place),
    field(t('evoForGroup'), forGroup, t('evoForGroupHelp')),
    rsvpBox,
    slotsBox,
    visibility,
    repeatBox,
    toggle,
    moreBox,
    el('p', {
      class: 'evo-error',
      'data-evo-error': true,
      role: 'alert'
    }),
    el('div', { class: 'evo-buttons' },
      el('button', {
        type: 'submit',
        class: 'btn',
        text: t('evoSave')
      }),
      el('button', {
        type: 'button',
        class: 'btn ghost',
        text: t('evoCancelForm'),
        onclick: close
      })));
    allDay.id = 'evo-allday';
    open(e ? t('evoEdit') : t('evoNew'), form);
  }

  // ---- the bar ------------------------------------------------------------
  root.querySelector('[data-evo-today]').addEventListener('click', () => {
    state.date = today;
    load();
  });
  root.querySelector('[data-evo-prev]').addEventListener('click', () => {
    state.date = state.view === 'month' ? addMonths(state.date, -1) : addDays(state.date, -7);
    load();
  });
  root.querySelector('[data-evo-next]').addEventListener('click', () => {
    state.date = state.view === 'month' ? addMonths(state.date, 1) : addDays(state.date, 7);
    load();
  });
  root.querySelectorAll('[data-evo-view]').forEach(b => b.addEventListener('click', () => {
    state.view = b.getAttribute('data-evo-view');
    load();
  }));
  root.querySelector('[data-evo-new]').addEventListener('click', ev => {
    opener = ev.currentTarget;
    showForm(null, state.view === 'month' && state.date.slice(0, 7) === today.slice(0, 7) ? today : state.date);
  });
  window.addEventListener('keydown', ev => {
    if (dialog.open || ev.target.closest('input, textarea, select')) {
      return;
    }
    if (ev.key === 't') {
      state.date = today;
      load();
    }
  });
  load();
}());
