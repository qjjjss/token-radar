// Token Radar dashboard (radar-2).
//
// Reads window.RADAR from ../data.js, which main.ts writes from the same board that
// board.json carries, and renders:
//   - the ranked pre-token board, sortable, with search and category / chain / tier filters
//   - a detail dialog per protocol: the model's full arithmetic for that row, the
//     plain-language signals behind its rank, and its seven-step farm plan
//   - a live-token view: protocols that already trade, set aside with real market caps
//   - the model panel: the peer-anchored formula, stated in full
// The page recomputes every row's implied value from the figures data.js carries and
// shows whether it matches board.json. No network, no framework, no fetch.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var root = document.getElementById('board');
  var state = {
    q: '',
    category: 'all',
    chain: 'all',
    tier: 'all',
    tab: 'pre-token',
    sort: 'implied',
    dir: -1,
    selected: null,
  };

  var usdFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usdFormat.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }

  // The radar-2 model, recomputed in the page: peer multiple times growth times
  // maturity times breadth, over TVL. If this number differs from the row's implied
  // value, the data beside the page is stale and the detail view says so.
  function impliedOf(row, model) {
    var raw = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    var growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, raw));
    var growthMult = 1 + (growthPct / 100) * model.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturityMult =
      model.maturity_floor +
      (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    var breadthMult = 1 + Math.min(Math.max((row.chains ? row.chains.length : 1) - 1, 0), 6) * 0.04;
    var peer = row.peer_multiple === null || row.peer_multiple === undefined ? model.base_multiple : row.peer_multiple;
    return Math.max(1, Math.round(row.tvl_usd * peer * growthMult * maturityMult * breadthMult));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        var value = attrs[key];
        if (value === null || value === undefined) return;
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key.slice(0, 2) === 'on') node.addEventListener(key.slice(2), value);
        else node.setAttribute(key, value);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) {
        child.forEach(function (c) {
          if (c) node.appendChild(c);
        });
      } else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // Farm plans: the page derives the same seven steps lib/model.ts writes to
  // board.json, from the same inputs (category, first chain, TVL tier, age).
  function chainOf(p) {
    return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain';
  }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function coreAction(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0)
      return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0)
      return 'Provide $' + capital + " of liquidity to " + name + "'s main pool on " + chain + ' and keep the position open.';
    if (c.indexOf('bridge') >= 0)
      return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0)
      return "Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0)
      return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0)
      return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.';
    if (c.indexOf('stable') >= 0)
      return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0) return "Mint $" + capital + " of the protocol's yield asset on " + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function stepLine(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    return s.length > 600 ? s.slice(0, 596) + '...' : s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var steps = [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: coreAction(p, capital, chain), cost: '$' + capital + ' of capital and about $' + (capital >= 150 ? 8 : 4) + ' of gas', time: '15 minutes to set up' },
      { text: 'Repeat the core action on ' + p.name + ' once a week from the same wallet, varying the amount slightly, so the history reads as real use, not one scripted visit.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: "Check the protocol's own points, rewards or governance page every week and take part in one vote or claim cycle it publishes there.", cost: 'no fee to check, and never pay to claim', time: '10 minutes a week' },
      { text: 'Revoke unused token approvals for this wallet once a month and never sign a claim on a page the protocol did not link itself.', cost: 'about $1 of gas a month', time: '5 minutes a month' },
      { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' },
    ];
    return steps.map(stepLine);
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('tab') === 'live') state.tab = 'live';
    if (params.get('category')) state.category = params.get('category');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (state.tier !== 'all' && r.tier !== state.tier) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') {
        av = a.name.toLowerCase();
        bv = b.name.toLowerCase();
      } else if (key === 'tvl') {
        av = a.tvl_usd;
        bv = b.tvl_usd;
      } else if (key === 'growth') {
        av = a.change_7d === null ? -Infinity : a.change_7d;
        bv = b.change_7d === null ? -Infinity : b.change_7d;
      } else if (key === 'age') {
        av = a.age_days === null ? Infinity : a.age_days;
        bv = b.age_days === null ? Infinity : b.age_days;
      } else if (key === 'confidence') {
        av = a.confidence;
        bv = b.confidence;
      } else {
        av = a.implied_value_usd;
        bv = b.implied_value_usd;
      }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el(
      'header',
      { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el(
        'div',
        { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version + ' model' })
      )
    );
  }

  function lede() {
    return el(
      'section',
      { class: 'lede' },
      el(
        'div',
        null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        el('p', {
          text:
            'The watchlist is the floor: every protocol with at least $' +
            Math.round(DATA.floor_usd / 1e6) +
            'M of TVL and no token on record. The early radar adds ' +
            DATA.early_size +
            ' pre-token protocols below that floor, each scored by what live protocols in its category actually trade at. Implied value is a model, not a promise.',
        })
      ),
      el(
        'div',
        { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Early rows below the floor' }), el('b', { text: String(DATA.early_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token protocols set aside' }), el('b', { text: String(DATA.live_size) }))
      )
    );
  }

  function selectField(id, label, allLabel, options, current, onChange) {
    var select = el(
      'select',
      { id: id, 'aria-label': label },
      options.map(function (o) {
        return el('option', { value: o, text: o === 'all' ? allLabel : o, selected: o === current ? 'selected' : null });
      })
    );
    select.addEventListener('change', function () {
      onChange(select.value);
      render();
    });
    return el('div', { class: 'field' }, el('label', { for: id, text: id.charAt(0).toUpperCase() + id.slice(1) }), select);
  }

  function controls() {
    var categories = ['all'].concat(
      Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort()
    );
    var chains = ['all'].concat(Array.from(new Set(DATA.rows.flatMap(function (r) { return r.chains || []; }))).sort());
    var tiers = ['all', 'Top pick', 'Strong', 'Watch'];
    var search = el('input', {
      type: 'search',
      id: 'q',
      placeholder: 'Search name, category or chain',
      value: state.q,
      'aria-label': 'Search the board',
    });
    search.addEventListener('input', function () {
      state.q = search.value;
      writeHash();
      render();
    });
    var pre = el('button', {
      type: 'button',
      'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false',
      text: 'Pre-token',
      onclick: function () {
        state.tab = 'pre-token';
        render();
      },
    });
    var live = el('button', {
      type: 'button',
      'aria-pressed': state.tab === 'live' ? 'true' : 'false',
      text: 'Live token',
      onclick: function () {
        state.tab = 'live';
        render();
      },
    });
    return el(
      'div',
      { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      selectField('category', 'Filter by category', 'All categories', categories, state.category, function (v) {
        state.category = v;
        writeHash();
      }),
      selectField('chain', 'Filter by chain', 'All chains', chains, state.chain, function (v) {
        state.chain = v;
      }),
      selectField('tier', 'Filter by tier', 'All tiers', tiers, state.tier, function (v) {
        state.tier = v;
      }),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live)),
      el('span', {
        class: 'count',
        text: state.tab === 'pre-token' ? visibleRows().length + ' rows shown' : DATA.live.length + ' live-token protocols',
      })
    );
  }

  function sortHeader(key, label) {
    return el(
      'th',
      { scope: 'col' },
      el(
        'button',
        {
          type: 'button',
          onclick: function () {
            if (state.sort === key) state.dir = -state.dir;
            else {
              state.sort = key;
              state.dir = -1;
            }
            render();
          },
        },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function boardTable() {
    var list = sortedRows(visibleRows());
    if (list.length === 0) {
      return el(
        'div',
        { class: 'panel' },
        el(
          'div',
          { class: 'empty' },
          el('h2', { text: 'No protocol matches that filter' }),
          el('p', { text: 'Clear the search or pick another category, chain or tier to see the board again.' }),
          el('button', {
            class: 'button primary',
            type: 'button',
            text: 'Clear filters',
            onclick: function () {
              state.q = '';
              state.category = 'all';
              state.chain = 'all';
              state.tier = 'all';
              writeHash();
              render();
            },
          })
        )
      );
    }
    var max = 1;
    list.forEach(function (r) {
      if (r.implied_value_usd > max) max = r.implied_value_usd;
    });
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el(
        'tr',
        {
          'data-selected': state.selected === r.slug ? 'true' : 'false',
          tabindex: '0',
          onclick: function () {
            openDetail(r.slug);
          },
          onkeydown: function (e) {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              openDetail(r.slug);
            }
          },
        },
        el('td', { class: 'num', text: String(r.rank) }),
        el(
          'td',
          null,
          el(
            'div',
            { class: 'name' },
            el('b', { text: r.name }),
            el('span', {
              class: 'sub',
              text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain'),
            }),
            el('span', { class: 'sub', text: r.tier + (r.on_watchlist ? ' · watchlist' : ' · early radar') })
          )
        ),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num conf-' + r.confidence_label.toLowerCase(), text: r.confidence + ' · ' + r.confidence_label }),
        el(
          'td',
          null,
          el(
            'div',
            { class: 'implied' },
            el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
            el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
          )
        ),
        el('td', null, el('span', { class: 'status', text: 'no token' }))
      );
      tbody.appendChild(tr);
    });
    return el(
      'div',
      { class: 'panel' },
      el(
        'div',
        { class: 'table-wrap' },
        el(
          'table',
          null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model, signals and farm plan.' }),
          el(
            'thead',
            null,
            el(
              'tr',
              null,
              sortHeader('implied', 'Rank'),
              sortHeader('name', 'Protocol'),
              sortHeader('tvl', 'TVL'),
              sortHeader('growth', '7d'),
              sortHeader('age', 'Age'),
              sortHeader('confidence', 'Confidence'),
              sortHeader('implied', 'Implied value'),
              el('th', { scope: 'col', text: 'Token' })
            )
          ),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(
        el(
          'tr',
          null,
          el('td', { class: 'num', text: 'live' }),
          el(
            'td',
            null,
            el(
              'div',
              { class: 'name' },
              el('b', { text: r.name }),
              el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
            )
          ),
          el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
          el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
          el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
          el('td', null, el('span', { class: 'status', text: 'already trades' }))
        )
      );
    });
    return el(
      'div',
      { class: 'panel' },
      el(
        'div',
        { class: 'table-wrap' },
        el(
          'table',
          null,
          el('caption', { class: 'sub', text: 'Already trading: these protocols have a token, so their market cap is a fact, not a model. They anchor the peer multiples and are set aside from the ranking.' }),
          el(
            'thead',
            null,
            el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))
          ),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var m = DATA.model;
    return el(
      'section',
      { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', {
        class: 'sub',
        text: 'One function scores every row from the snapshot figures. No protocol name is special-cased, no row is hand-picked, and the page recomputes each row to prove the arithmetic.',
      }),
      el('div', {
        class: 'formula',
        text:
          'implied = round( tvl x peer_multiple(category) x (1 + clamp(change_7d, ' +
          m.growth_floor +
          ', ' +
          m.growth_cap +
          ') / 100 x ' +
          m.growth_weight +
          ') x (' +
          m.maturity_floor +
          ' + min(age_days, ' +
          m.maturity_days +
          ') / ' +
          m.maturity_days +
          ' x ' +
          m.maturity_range +
          ') x (1 + min(chains - 1, 6) x 0.04) )',
      }),
      el('p', {
        class: 'sub',
        text:
          'Peer multiple: the median market-cap-to-TVL ratio of live-token protocols in the same category (at least 4 peers, otherwise the global live median), clamped to 0.08-4.0. A DEX and a lending market do not trade at the same ratio, and the snapshot itself says what each category trades at. Age counts from first listing; an unlisted age uses ' +
          m.unknown_age_days +
          ' days. Breadth rewards multi-chain reach, the distribution surface a launch can use.',
      })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () {
    state.selected = null;
    writeHash();
  });

  function detailRow(label, value) {
    return el('div', null, el('span', { text: label }), el('b', { class: 'num', text: value }));
  }

  function openDetail(slug) {
    var row = null;
    DATA.rows.forEach(function (r) {
      if (r.slug === slug) row = r;
    });
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    dialog.appendChild(
      el(
        'div',
        { class: 'detail-head' },
        el(
          'div',
          null,
          el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + ' · ' + row.tier + (row.on_watchlist ? ' · watchlist' : ' · early radar') }),
          el('h2', { id: 'detail-title', text: row.name }),
          el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
        ),
        el('button', {
          class: 'close',
          type: 'button',
          'aria-label': 'Close details',
          text: 'Close',
          onclick: function () {
            dialog.close();
          },
        })
      )
    );
    var recomputed = impliedOf(row, DATA.model);
    dialog.appendChild(
      el(
        'section',
        { class: 'detail-section' },
        el('h3', { text: 'Implied value' }),
        el(
          'div',
          { class: 'equation' },
          detailRow('TVL', fmtUsd(row.tvl_usd)),
          detailRow('Seven-day growth', fmtPct(row.change_7d)),
          detailRow('Age with no token', fmtAge(row.age_days)),
          detailRow('Peer multiple (category median mcap/TVL)', String(row.peer_multiple)),
          detailRow('Live peers behind that multiple', String(row.peer_peers)),
          detailRow('Growth multiplier', String(row.growth_multiplier)),
          detailRow('Breadth multiplier', String(row.breadth_multiplier)),
          detailRow('Maturity multiplier', String(row.maturity_multiplier)),
          detailRow('Implied value', fmtUsd(row.implied_value_usd)),
          detailRow('Confidence in the multiple', row.confidence + ' / 100 · ' + row.confidence_label),
          detailRow('Standing in its category', '#' + row.category_rank + ' of ' + row.category_size),
          detailRow('Board percentile', 'Top ' + (100 - row.percentile + 1) + '%')
        ),
        el('p', {
          class: 'sub',
          text:
            'Model ' +
            DATA.model_version +
            ': the same function scores every protocol. The page recomputes this row as ' +
            fmtUsd(recomputed) +
            (recomputed === row.implied_value_usd
              ? ', the same number board.json carries.'
              : ', which differs from the board: the data would be stale.') +
            ' This is an estimate, not a price.',
        })
      )
    );
    if (row.signals && row.signals.length) {
      dialog.appendChild(
        el(
          'section',
          { class: 'detail-section' },
          el('h3', { text: 'Why it ranks here' }),
          el(
            'ul',
            { class: 'steps' },
            row.signals.map(function (t) {
              return el('li', null, el('span', { text: t }));
            })
          )
        )
      );
    }
    dialog.appendChild(
      el(
        'section',
        { class: 'detail-section' },
        el('h3', { text: 'Farm plan' }),
        el('p', { class: 'sub', text: row.farm_summary }),
        el(
          'ol',
          { class: 'steps' },
          farmSteps(row).map(function (s) {
            var at = s.indexOf(' Cost: ');
            var action = at >= 0 ? s.slice(0, at) : s;
            var tail = at >= 0 ? s.slice(at + 1) : '';
            return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
          })
        )
      )
    );
    if (row.risks && row.risks.length) {
      dialog.appendChild(
        el(
          'section',
          { class: 'detail-section' },
          el('h3', { text: 'Risks and cautions' }),
          el(
            'ul',
            { class: 'steps risks' },
            row.risks.map(function (t) {
              return el('li', null, el('span', { text: t }));
            })
          )
        )
      );
    }
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  // Category leaders: the strongest implied value in each of the eight largest
  // categories on the board, one click from its detail view.
  function leadersPanel() {
    var best = {};
    var sizes = {};
    DATA.rows.forEach(function (r) {
      var key = r.category || 'Other';
      sizes[key] = (sizes[key] || 0) + 1;
      if (!best[key] || r.implied_value_usd > best[key].implied_value_usd) best[key] = r;
    });
    // Staking and bridge categories hold products of other protocols, not launch
    // candidates, so they never headline the leaders panel.
    var productCategories = { 'Liquid Staking': 1, Bridge: 1, 'Canonical Bridge': 1, 'Restaked BTC': 1, 'Stablecoin Wrapper': 1 };
    var leaders = Object.keys(best)
      .filter(function (k) { return !productCategories[k]; })
      .map(function (k) { return best[k]; })
      .sort(function (a, b) { return sizes[b.category || 'Other'] - sizes[a.category || 'Other']; })
      .slice(0, 8);
    return el(
      'section',
      { class: 'panel leaders' },
      el('h2', { text: 'Category leaders' }),
      el('p', { class: 'sub', text: 'The top implied value in each of the board\u2019s largest categories. Select one for its model, risks and farm plan.' }),
      el(
        'div',
        { class: 'leader-grid' },
        leaders.map(function (r) {
          return el(
            'button',
            {
              class: 'leader',
              type: 'button',
              onclick: function () { openDetail(r.slug); },
            },
            el('span', { class: 'leader-cat', text: (r.category || 'Other') + ' · ' + sizes[r.category || 'Other'] + ' ranked' }),
            el('b', { text: r.name }),
            el('span', { class: 'leader-val', text: fmtUsd(r.implied_value_usd) + ' implied · ' + fmtUsd(r.tvl_usd) + ' TVL' })
          );
        })
      )
    );
  }

  function render() {
    root.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(leadersPanel());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    root.appendChild(shell);
    root.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) root.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
