(function() {
'use strict';

var BAR_COLORS = ['#ff8904','#ffb900','#00bc7d','#00d3f2','#00d5be','#51a2ff','#7c86ff','#9ae600','#a684ff','#ed6aff'];
var tokenPriceByModel = Object.create(null);

function fmt(n) {
  if (n == null) return '—';
  if (typeof n === 'number' && n > 1e12) return (n / 1e12).toFixed(1) + 'T';
  if (typeof n === 'number' && n > 1e9) return (n / 1e9).toFixed(1) + 'B';
  if (typeof n === 'number' && n > 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (typeof n === 'number' && n > 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(n ?? '—');
}

function fmtCost(n) {
  if (n == null) return '—';
  if (Number(n) === 0) return '$0.00';
  if (n < 0.01) return '$' + Number(n).toFixed(4);
  return '$' + Number(n).toFixed(2);
}

function fmtCostShort(n) {
  if (n == null) return '—';
  if (Number(n) === 0) return '$0.00';
  if (n < 0.01) return '$' + Number(n).toFixed(4);
  return '$' + Number(n).toFixed(0);
}

function fmtPct(n) {
  if (n == null) return '—';
  return n.toFixed(1) + '%';
}

function fmtTokens(n) {
  if (n >= 1e12) return (n / 1e12).toFixed(n >= 1e13 ? 0 : 1) + 'T';
  if (n >= 1e9)  return (n / 1e9).toFixed(n >= 1e10 ? 0 : 1) + 'B';
  if (n >= 1e6)  return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3)  return (n / 1e3).toFixed(1) + 'K';
  return String(n);
}

function displayModelName(model) {
  // Strip known provider prefixes for display (keep data-model raw for highlighting)
  return model.replace(/^(stepfun|deepseek-ai|deepseek|openrouter|arcee-ai|nvidia|x-ai|zai-org|nex-agi)\//, '');
}

function getPPMColor(price) {
  if (price <= 0.10) return '#4ade80';   // verde
  if (price <= 0.20) return '#facc15';   // amarillo
  if (price <= 0.50) return '#fb923c';   // naranja
  return '#f87171';                       // naranja rojizo
}

function getEffectiveModelPrice(entry) {
  if (entry && Object.prototype.hasOwnProperty.call(tokenPriceByModel, entry.model)) {
    return tokenPriceByModel[entry.model];
  }
  return entry && entry.price_per_1m != null ? Number(entry.price_per_1m) : 0;
}

function cacheMetricMarkup(tokens) {
  return '<span class="cache-label-full">Cache In</span>' +
    '<span class="cache-label-short">C. In</span> ' + fmtTokens(tokens || 0);
}

function refreshModelPrices() {
  document.querySelectorAll('[data-model-price="true"]').forEach(function(el) {
    var row = el.closest('[data-model]');
    var model = row ? row.getAttribute('data-model') : null;
    if (model && Object.prototype.hasOwnProperty.call(tokenPriceByModel, model)) {
      el.textContent = 'Cost M/T ' + fmtCost(tokenPriceByModel[model]);
    }
  });
}

function fmtDateTimeArt(ts, fallback) {
  if (!ts) return fallback || '—';
  try {
    return new Intl.DateTimeFormat(window.SS_I18N ? window.SS_I18N.intlLocale() : 'es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(new Date(ts * 1000)).replace(',', '');
  } catch (err) {
    return fallback || '—';
  }
}

Chart.defaults.color = '#808080';
Chart.defaults.font.family = '"IBM Plex Mono", monospace';
Chart.defaults.font.size = 11;
Chart.defaults.font.weight = '500';
Chart.defaults.animation = false;

// --- Dashboard ---
if (document.querySelector('.stats-grid')) {

  function displayUncachedInput(item) {
    if (item && item.input_tokens_uncached != null) return Number(item.input_tokens_uncached) || 0;
    return Number(item && item.input_tokens || 0);
  }

  function displayCacheInput(item) {
    if (item && item.cache_input_tokens != null) return Number(item.cache_input_tokens) || 0;
    return Number(item && item.cache_tokens || 0);
  }

  // Summary
  fetch('/api/summary')
    .then(function(r) { return r.json(); })
    .then(function(d) {
      var cli = d.header_totals_cli;
      var ts = cli ? cli.sessions : d.total_sessions;
      var tc = cli ? cli.cost : d.total_cost;
      var tr = cli ? cli.requests : d.total_requests;
      document.querySelector('[data-stat="total-cost"]').textContent = fmtCostShort(tc);
      var totalTk = cli ? cli.total_tokens : d.total_tokens;
      document.querySelector('[data-stat="total-tokens"]').textContent = fmt(totalTk);
      document.querySelector('[data-stat="total-sessions"]').textContent = fmt(ts);
      document.querySelector('[data-stat="cache-ratio"]').textContent = fmtPct(cli ? cli.cache_ratio : d.cache_ratio);
      document.querySelector('[data-stat="total-requests"]').textContent = fmt(tr);
      var accounting = cli && cli.input_tokens_uncached != null ? cli : {
        input_tokens: d.total_input_tokens,
        input_tokens_uncached: d.total_input_tokens_uncached,
        output_tokens: d.total_output_tokens,
        cache_input_tokens: d.total_cache_input_tokens,
        total_tokens: d.total_tokens
      };
      var accountingValues = {
        input: accounting.input_tokens_uncached,
        output: accounting.output_tokens,
        'cache-input': accounting.cache_input_tokens,
        total: accounting.total_tokens,
        'raw-input': accounting.input_tokens
      };
      Object.keys(accountingValues).forEach(function(key) {
        var el = document.querySelector('[data-accounting="' + key + '"]');
        if (el) el.textContent = fmt(accountingValues[key]);
      });
      var sc = document.getElementById('session-count');
      if (sc) sc.textContent = fmt(d.total_sessions);
      var upd = document.getElementById('updated-badge');
      if (upd && d.last_updated) upd.textContent = 'Actualizado ' + d.last_updated;
    });

  // --- Today Summary (hora Argentina) ---
  var todaySection = document.getElementById('today-section');
  var todayModels = document.getElementById('today-models');
  var todayRangeTabs = document.querySelectorAll('.today-range-tab');
  var todayTitle = todaySection.querySelector('.section-title-sm');
  var RANGE_LABELS = {
    today: (window.SS_I18N ? window.SS_I18N.t('rangelabel.today') : 'Hoy'),
    yesterday: (window.SS_I18N ? window.SS_I18N.t('rangelabel.yesterday') : 'Ayer'),
    '48h': (window.SS_I18N ? window.SS_I18N.t('rangelabel.48h') : '\u00daltimas 48hs'),
    '7d': (window.SS_I18N ? window.SS_I18N.t('rangelabel.7d') : '\u00daltimos 7 d\u00edas')
  };

  function loadTodaySummary(range) {
    fetch('/api/today-summary?range=' + range)
      .then(function(r) { return r.json(); })
      .then(function(d) {
        if (!d || !d.top_models || d.top_models.length === 0) {
          if (range === 'today') {
            todayRangeTabs.forEach(function(t) {
              t.removeAttribute('data-active');
              t.setAttribute('aria-selected', 'false');
            });
            var yesterdayTab = todaySection.querySelector('[data-range="yesterday"]');
            if (yesterdayTab) {
              yesterdayTab.setAttribute('data-active', 'true');
              yesterdayTab.setAttribute('aria-selected', 'true');
            }
            loadTodaySummary('yesterday');
            return;
          }
          todaySection.classList.remove('has-data');
          return;
        }
        todaySection.classList.add('has-data');
        document.getElementById('today-input').textContent = fmt(d.total_input_tokens_uncached);
        document.getElementById('today-output').textContent = fmt(d.total_output_tokens);
        document.getElementById('today-cache').textContent = fmt(d.total_cache_input_tokens);
        document.getElementById('today-ratio').textContent = fmtPct(d.cache_ratio);
        document.getElementById('today-sessions').textContent = fmt(d.total_sessions);
        document.getElementById('today-requests').textContent = fmt(d.total_requests);
        document.getElementById('today-tokens').textContent = fmt(d.total_tokens);
        document.getElementById('today-cost').textContent = fmtCost(d.total_cost);

        todayModels.innerHTML = '';
        d.top_models.forEach(function(m, i) {
          var row = document.createElement('div');
          row.className = 'today-model-row';
          row.setAttribute('data-model', m.model);
          var barPct = m.percent;
          var cacheRatio = typeof m.cache_ratio === 'number' ? m.cache_ratio : 0;
          row.innerHTML =
            '<span class="today-model-rank">' + String(i + 1).padStart(2, '0') + '</span>' +
            '<span class="today-model-name">' + displayModelName(m.model) + '</span>' +
            '<span class="today-model-reqs">' + fmt(m.requests) + ' req</span>' +
            '<span class="today-model-ioc i">In ' + fmtTokens(displayUncachedInput(m)) + '</span>' +
            '<span class="today-model-sep">-</span>' +
            '<span class="today-model-ioc o">Out ' + fmtTokens(m.output_tokens) + '</span>' +
            '<span class="today-model-sep">-</span>' +
            '<span class="today-model-ioc c">' + cacheMetricMarkup(displayCacheInput(m)) + '</span>' +
            '<span class="today-model-sep">-</span>' +
            ((m.cache_write_tokens || 0) > 0 ?
              '<span class="today-model-ioc cw">Cache W ' + fmtTokens(m.cache_write_tokens) + '</span>' +
              '<span class="today-model-sep">-</span>' : '') +
            '<span class="today-model-cache-ratio">Ratio ' + fmtPct(cacheRatio) + '</span>' +
            '<span class="today-model-sep">-</span>' +
            '<span class="today-model-total">Total ' + fmtTokens(m.tokens) + '</span>' +
            '<span class="today-model-sep">-</span>' +
            '<span class="today-model-cost">' + (window.SS_I18N ? window.SS_I18N.t('dyn.lbl_cost') : 'Costo') + ' ' + fmtCost(m.cost) + '</span>' +
            '<span class="today-model-sep">-</span>' +
            '<span class="today-model-price" data-model-price="true">Cost M/T ' + fmtCost(getEffectiveModelPrice(m)) + '</span>' +
            '<span class="today-model-sep">-</span>' +
            '<span class="today-model-pct">' + barPct + '%</span>';
          todayModels.appendChild(row);
        });
      })
      .catch(function(err) { console.error('today-summary error:', err); });
  }

  loadTodaySummary('today');

  todayRangeTabs.forEach(function(tab) {
    tab.addEventListener('click', function() {
      todayRangeTabs.forEach(function(t) {
        t.removeAttribute('data-active');
        t.setAttribute('aria-selected', 'false');
      });
      tab.setAttribute('data-active', 'true');
      tab.setAttribute('aria-selected', 'true');
      loadTodaySummary(tab.getAttribute('data-range'));
    });
  });

  // --- Top Models (12 meses semanal, colores por modelo) ---
  // 20 colores distinguibles para los top 20 modelos
  var MODEL_COLORS = ['#ff8904','#ffb900','#00bc7d','#00d3f2','#51a2ff','#7c86ff','#ed6aff','#ff5e5e','#9ae600','#c77dff','#ffd23f','#00d5be','#a684ff','#f15bb5','#7fb069','#ff073a','#0eb7c0','#b8d12a','#ff6b9d','#8b5cf6'];
  var GRAY = '#808080';

  function isColumnLabelHidden(i, count) {
    // Mostrar ~8 labels para 52 semanas
    if (count <= 8) return false;
    if (count <= 14) return i % 2 !== 0 && i !== count - 1;
    var interval = Math.max(1, Math.round(count / 8));
    return i !== count - 1 && i % interval !== 0;
  }

  function getMaxTotal(points) {
    var max = 0;
    points.forEach(function(p) {
      var t = 0;
      (p.segments || []).forEach(function(s) { t += s.value; });
      if (t > max) max = t;
    });
    if (max === 0) return 1;
    return max;
  }

  function getBarHeight(total, max) {
    if (total <= 0) return 0;
    return Math.max(2, Math.min(100, total / max * 100));
  }

  function getYAxisStep(maxVal) {
    if (maxVal <= 0) return 1;
    var rough = maxVal / 4;
    var power = Math.pow(10, Math.floor(Math.log10(rough)));
    var normalized = rough / power;
    var factor = 1;
    if (normalized > 5) factor = 10;
    else if (normalized > 2) factor = 5;
    else if (normalized > 1) factor = 2;
    return factor * power;
  }

  function getYAxisWidth(maxVal) {
    return Math.max(60, Math.min(88, fmtTokens(maxVal).length * 8 + 12));
  }

  function getBarGap(totalPoints) {
    if (totalPoints >= 28) return 3;
    if (totalPoints >= 20) return 4;
    if (totalPoints >= 12) return 6;
    return 8;
  }

  function buildBar(barEl, point, pointIndex, maxTotal, totalPoints, getModelColor) {
    var total = 0;
    var totalCost = 0;
    (point.segments || []).forEach(function(s) { total += s.value; totalCost += s.cost || 0; });

    barEl.setAttribute('data-slot', 'top-models-bar');
    barEl.className = 'top-models-bar';
    barEl.setAttribute('role', 'button');
    barEl.setAttribute('tabindex', '0');
    barEl.setAttribute('aria-expanded', 'false');
    barEl.setAttribute('aria-label', point.date + ': ' + fmtTokens(total) + ' tokens');
    barEl.style.setProperty('--bar-height', getBarHeight(total, maxTotal) + '%');

    if (total === 0) return;

    var stack = document.createElement('div');
    stack.setAttribute('data-slot', 'top-models-stack');
    stack.className = 'top-models-stack';

    var visible = point.segments.filter(function(s) { return s.value > 0; });
    var sorted = visible.slice().sort(function(a, b) { return b.value - a.value; });
    stack.style.gridTemplateRows = sorted.map(function(s) {
      return (s.value / total * 100).toFixed(3) + '%';
    }).join(' ');

    sorted.forEach(function(s) {
      var el = document.createElement('i');
      el.setAttribute('data-model', s.model);
      el.setAttribute('title', displayModelName(s.model));
      el.style.background = getModelColor(s.model);
      stack.appendChild(el);
    });

    barEl.appendChild(stack);

    // Tooltip
    var tip = document.createElement('div');
    tip.setAttribute('data-component', 'chart-tooltip');
    tip.className = 'chart-tooltip';
    var threshold = totalPoints - Math.max(4, Math.floor(totalPoints * 0.4));
    tip.setAttribute('data-placement', pointIndex >= threshold ? 'left' : 'right');

    var strong = document.createElement('strong');
    strong.textContent = point.date;
    tip.appendChild(strong);

    var sub = document.createElement('span');
    sub.textContent = fmtTokens(total) + (window.SS_I18N ? window.SS_I18N.t('dyn.tooltip_total') : ' total  \u00b7  ') + fmtCost(totalCost);
    tip.appendChild(sub);

    var divider = document.createElement('div');
    divider.setAttribute('data-slot', 'tooltip-divider');
    divider.className = 'tooltip-divider';
    tip.appendChild(divider);

    visible.slice().sort(function(a, b) { return b.value - a.value; }).forEach(function(s) {
      var p = document.createElement('p');
      var label = document.createElement('span');
      label.className = 'tooltip-label';
      var dot = document.createElement('i');
      dot.style.background = getModelColor(s.model);
      label.appendChild(dot);
      var nameSpan = document.createElement('span');
      nameSpan.textContent = displayModelName(s.model);
      label.appendChild(nameSpan);
      p.appendChild(label);
      var b = document.createElement('b');
      b.textContent = fmtTokens(s.value) + '  ' + fmtCost(s.cost);
      p.appendChild(b);
      tip.appendChild(p);
    });

    barEl.appendChild(tip);

    var tooltipTimer = null;
    function closeTooltip() {
      barEl.setAttribute('data-tooltip-open', 'false');
      barEl.setAttribute('aria-expanded', 'false');
    }
    function toggleTooltip() {
      var shouldOpen = barEl.getAttribute('data-tooltip-open') !== 'true';
      if (tooltipTimer) window.clearTimeout(tooltipTimer);
      document.querySelectorAll('.top-models-bar[data-tooltip-open="true"]').forEach(function(other) {
        other.setAttribute('data-tooltip-open', 'false');
        other.setAttribute('aria-expanded', 'false');
      });
      barEl.setAttribute('data-tooltip-open', shouldOpen ? 'true' : 'false');
      barEl.setAttribute('aria-expanded', shouldOpen ? 'true' : 'false');
      if (shouldOpen) {
        tooltipTimer = window.setTimeout(closeTooltip, 3500);
      }
    }

    barEl.addEventListener('click', function() {
      if (window.matchMedia && window.matchMedia('(hover: none), (pointer: coarse)').matches) {
        toggleTooltip();
      }
    });
    barEl.addEventListener('keydown', function(event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggleTooltip();
      }
    });
  }

  function buildLeaderCard(entry, onToggle) {
    var card = document.createElement('div');
    card.className = 'today-model-row leader-card';
    card.setAttribute('data-model', entry.model);
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    card.setAttribute('aria-pressed', 'false');

    function addMetric(className, text) {
      var el = document.createElement('span');
      el.className = className;
      el.textContent = text;
      card.appendChild(el);
      return el;
    }

    var displayInput = entry.input_tokens_uncached != null
      ? entry.input_tokens_uncached
      : entry.input_tokens;
    var displayCache = entry.cache_input_tokens != null
      ? entry.cache_input_tokens
      : entry.cache_tokens;
    var cacheRatio = entry.cache_ratio == null
      ? '—'
      : fmtPct(Number(entry.cache_ratio));

    addMetric('today-model-rank', String(entry.rank).padStart(2, '0'));
    addMetric('today-model-name', displayModelName(entry.model));
    addMetric('today-model-reqs', fmt(entry.requests || 0) + ' req');
    addMetric('today-model-ioc i', 'In ' + fmtTokens(displayInput || 0));
    addMetric('today-model-sep', '-');
    addMetric('today-model-ioc o', 'Out ' + fmtTokens(entry.output_tokens || 0));
    addMetric('today-model-sep', '-');
    var cacheMetric = document.createElement('span');
    cacheMetric.className = 'today-model-ioc c';
    cacheMetric.innerHTML = cacheMetricMarkup(displayCache);
    card.appendChild(cacheMetric);
    addMetric('today-model-sep', '-');
    if ((entry.cache_write_tokens || 0) > 0) {
      addMetric('today-model-ioc cw', 'Cache W ' + fmtTokens(entry.cache_write_tokens));
      addMetric('today-model-sep', '-');
    }
    addMetric('today-model-cache-ratio', 'Ratio ' + cacheRatio);
    addMetric('today-model-sep', '-');
    addMetric('today-model-total', 'Total ' + fmtTokens(entry.tokens || 0));
    addMetric('today-model-sep', '-');
    addMetric('today-model-cost', (window.SS_I18N ? window.SS_I18N.t('dyn.lbl_cost') : 'Costo') + ' ' + fmtCost(entry.cost));
    addMetric('today-model-sep', '-');
    var priceMetric = addMetric('today-model-price', 'Cost M/T ' + fmtCost(getEffectiveModelPrice(entry)));
    priceMetric.setAttribute('data-model-price', 'true');
    addMetric('today-model-sep', '-');
    addMetric('today-model-pct', Number(entry.percent || 0).toFixed(1) + '%');

    card.title = entry.author
      ? entry.author + ' · $' + Number(entry.price_per_1m || 0).toFixed(2) + '/M'
      : '';
    card.addEventListener('click', function() {
      onToggle(entry.model);
    });
    card.addEventListener('keydown', function(event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onToggle(entry.model);
      }
    });

    return card;
  }

  function renderLeaderboard(container, entries, onToggle) {
    if (!container) return;
    container.innerHTML = '';
    if (!entries || entries.length === 0) return;
    entries.forEach(function(e) {
      container.appendChild(buildLeaderCard(e, onToggle));
    });
  }

  function createTopModelsSection(config) {
    var section = document.getElementById(config.sectionId);
    var chartEl = document.getElementById(config.chartId);
    var barsEl = document.getElementById(config.barsId);
    var axisEl = document.getElementById(config.axisId);
    var yAxisEl = document.getElementById(config.yAxisId);
    var leaderboardContainer = document.getElementById(config.leaderboardId);
    var selectedModels = new Set();
    var modelColorMap = {};
    var selectionLabel = config.selectionLabelId ? document.getElementById(config.selectionLabelId) : null;
    var clearButton = config.clearButtonId ? document.getElementById(config.clearButtonId) : null;

    if (!barsEl || !axisEl || !leaderboardContainer) return;

    function getModelColor(model) {
      return modelColorMap[model] || GRAY;
    }

    function syncHighlightState() {
      var hasSelection = selectedModels.size > 0;
      barsEl.querySelectorAll('.top-models-stack i').forEach(function(seg) {
        var matches = !hasSelection || selectedModels.has(seg.getAttribute('data-model'));
        seg.setAttribute('data-dimmed', matches ? 'false' : 'true');
      });
      leaderboardContainer.querySelectorAll('.leader-card').forEach(function(card) {
        var selected = selectedModels.has(card.getAttribute('data-model'));
        card.setAttribute('data-selected', selected ? 'true' : 'false');
        card.setAttribute('data-dimmed', hasSelection && !selected ? 'true' : 'false');
        card.setAttribute('aria-pressed', selected ? 'true' : 'false');
      });
      if (selectionLabel) {
        selectionLabel.textContent = hasSelection
          ? selectedModels.size + (selectedModels.size === 1 ? (window.SS_I18N ? window.SS_I18N.t('one_model_selected') : ' modelo seleccionado') : (window.SS_I18N ? window.SS_I18N.t('n_models_selected') : ' modelos seleccionados'))
          : (window.SS_I18N ? window.SS_I18N.t('all_models') : 'Todos los modelos');
      }
      if (clearButton) clearButton.disabled = !hasSelection;
    }

    function toggleModel(model) {
      if (selectedModels.has(model)) selectedModels.delete(model);
      else selectedModels.add(model);
      syncHighlightState();
    }

    if (clearButton) {
      clearButton.addEventListener('click', function() {
        selectedModels.clear();
        syncHighlightState();
      });
    }

    fetch(config.endpoint)
      .then(function(r) { return r.json(); })
      .then(function(data) {
        var rangeKey = data.range || config.rangeKey;
        var points = (data.usage && data.usage['All Users'] && data.usage['All Users'][rangeKey]) || [];
        var leaders = data.leaderboard || [];
        var topModels = data.topModels || [];

        if (section) {
          section.style.display = leaders.length > 0 ? 'block' : 'none';
        }

        modelColorMap = {};
        topModels.forEach(function(m, i) {
          modelColorMap[m] = MODEL_COLORS[i % MODEL_COLORS.length];
        });

        if (chartEl) {
          chartEl.setAttribute('data-range', rangeKey);
        }

        var maxTotal = getMaxTotal(points);
        var totalPoints = points.length;
        var yAxisStep = config.yAxisStep || getYAxisStep(maxTotal);

        if (chartEl) {
          chartEl.style.setProperty('--y-axis-width', getYAxisWidth(Math.ceil(maxTotal / yAxisStep) * yAxisStep) + 'px');
          chartEl.style.setProperty('--bar-gap', getBarGap(totalPoints) + 'px');
        }

        axisEl.innerHTML = '';
        points.forEach(function(p, i) {
          var cell = document.createElement('div');
          if (isColumnLabelHidden(i, totalPoints)) {
            cell.setAttribute('data-label-hidden', 'true');
          }
          var label = document.createElement('span');
          label.className = 'axis-label';
          var dateSpan = document.createElement('span');
          dateSpan.className = 'axis-date';
          dateSpan.textContent = p.date;
          label.appendChild(dateSpan);
          cell.appendChild(label);
          axisEl.appendChild(cell);
        });

        barsEl.innerHTML = '';
        points.forEach(function(p, i) {
          var bar = document.createElement('div');
          buildBar(bar, p, i, maxTotal, totalPoints, getModelColor);
          barsEl.appendChild(bar);
        });

        renderLeaderboard(leaderboardContainer, leaders, toggleModel);
        syncHighlightState();

        var sc = config.statsContainerId ? document.getElementById(config.statsContainerId) : null;
        if (sc && data.total_cost != null) {
          var statAttr = config.statsAttr || 'data-stat-30d';
          var statValues = {
            'total-input': fmt(data.total_input_tokens_uncached),
            'total-output': fmt(data.total_output_tokens),
            'total-cache': fmt(data.total_cache_input_tokens),
            'cache-ratio': fmtPct(data.cache_ratio),
            'total-sessions': fmt(data.total_sessions),
            'total-requests': fmt(data.total_requests),
            'total-tokens': fmt(data.total_tokens),
            'total-cost': fmtCostShort(data.total_cost)
          };
          Object.keys(statValues).forEach(function(key) {
            var el = sc.querySelector('[' + statAttr + '="' + key + '"]');
            if (el) el.textContent = statValues[key];
          });
        }

        if (yAxisEl) {
          yAxisEl.innerHTML = '';
          var maxVal = maxTotal;
          if (maxVal > 0) {
            var step = yAxisStep;
            var top = Math.ceil(maxVal / step) * step;
            var labels = [];
            for (var v = 0; v <= top; v += step) {
              labels.push(v);
            }
            labels.forEach(function(v) {
              var el = document.createElement('div');
              el.className = 'top-y-axis-label';
              el.textContent = fmtTokens(v);
              yAxisEl.appendChild(el);
            });
          }
        }
      })
      .catch(function(err) { console.error(config.endpoint + ' error:', err); });
  }

  createTopModelsSection({
    sectionId: 'top-models-30d',
    chartId: 'top-models-30d-chart',
    barsId: 'top-models-30d-bars',
    axisId: 'top-models-30d-axis',
    yAxisId: 'top-models-30d-y-axis',
    leaderboardId: 'top-models-30d-leaderboard',
    selectionLabelId: 'top-models-30d-selection',
    clearButtonId: 'top-models-30d-clear',
    endpoint: '/api/top-models-30d',
    rangeKey: '30D',
    statsContainerId: 'thirty-stats'
  });

  createTopModelsSection({
    sectionId: 'top-models',
    chartId: 'top-models-chart',
    barsId: 'top-bars',
    axisId: 'top-axis',
    yAxisId: 'top-y-axis',
    leaderboardId: 'leaderboard',
    selectionLabelId: 'top-models-selection',
    clearButtonId: 'top-models-clear',
    endpoint: '/api/top-models',
    rangeKey: '12M',
    statsContainerId: 'yearly-stats',
    statsAttr: 'data-stat-yearly'
  });

  // --- Activity (weekly timeseries) ---
  var activityCanvas = document.getElementById('activity-chart');
  var activityMetric = 'tokens';
  var activityChart = null;
  var sourcesLegend = document.getElementById('sources-legend');
  var sourcesLastData = null;

  var SOURCE_COLORS = {
    hermes: '#ff8904',
    opencode: '#3b82f6',
    codex: '#22c55e',
    zcode: '#06b6d4',
    cursor: '#a855f7',
    claude: '#d97757',
    antigravity: '#eab308',
    kilocode: '#64748b',
    legacy: '#94a3b8',
    unknown: '#ef4444'
  };

  function buildActivityDataset(rows, metric) {
    return rows.map(function(r) {
      if (metric === 'cost') return Number(r.cost || 0);
      if (metric === 'sessions') return Number(r.sessions || 0);
      if (r.total_tokens != null) return Number(r.total_tokens || 0);
      return Number(r.input_tokens || 0) + Number(r.output_tokens || 0) + Number(r.cache_tokens || 0);
    });
  }

  function activityLabel(metric, value) {
    if (metric === 'cost') return fmtCost(value);
    if (metric === 'sessions') return fmt(value);
    return fmt(value);
  }

  function buildSourcesDatasets(rows) {
    // rows: [{period, source, sessions, requests}, ...]
    var periods = [];
    var sourceMap = {};
    rows.forEach(function(r) {
      if (periods.indexOf(r.period) === -1) periods.push(r.period);
      if (!sourceMap[r.source]) sourceMap[r.source] = {};
      sourceMap[r.source][r.period] = Number(r.sessions || 0);
    });
    // Sort sources by total sessions descending
    var sortedSources = Object.keys(sourceMap).sort(function(a, b) {
      var totalA = Object.values(sourceMap[a]).reduce(function(s, v) { return s + v; }, 0);
      var totalB = Object.values(sourceMap[b]).reduce(function(s, v) { return s + v; }, 0);
      return totalB - totalA;
    });
    var datasets = [];
    sortedSources.forEach(function(source) {
      var data = periods.map(function(p) { return sourceMap[source][p] || 0; });
      datasets.push({
        label: source === 'claude' ? 'Claude Code' : source.charAt(0).toUpperCase() + source.slice(1),
        data: data,
        backgroundColor: SOURCE_COLORS[source] || '#808080',
        borderWidth: 0,
        barPercentage: 0.9,
        categoryPercentage: 0.96
      });
    });
    return { periods: periods, datasets: datasets };
  }

  function renderSourcesChart(rows) {
    if (!activityCanvas) return;
    sourcesLastData = rows;
    var built = buildSourcesDatasets(rows);
    var labels = built.periods.map(function(p) {
      var date = new Date(p + 'T00:00:00');
      var months = (window.SS_I18N ? window.SS_I18N.monthsShort() : ['ENE','FEB','MAR','ABR','MAY','JUN','JUL','AGO','SEP','OCT','NOV','DIC']);
      return String(date.getDate()).padStart(2, '0') + '/' + months[date.getMonth()];
    });

    if (activityChart) activityChart.destroy();
    activityChart = new Chart(activityCanvas.getContext('2d'), {
      type: 'bar',
      data: { labels: labels, datasets: built.datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            mode: 'index',
            callbacks: {
              label: function(ctx) {
                return ctx.dataset.label + ': ' + fmt(ctx.parsed.y) + (window.SS_I18N ? window.SS_I18N.t('dyn.sessions_word') : ' sesiones');
              }
            }
          }
        },
        scales: {
          x: { stacked: true, grid: { display: false }, ticks: { color: '#808080', maxTicksLimit: 8 } },
          y: {
            stacked: true,
            grid: { color: 'rgba(255,255,255,0.08)' },
            ticks: { color: '#808080', callback: function(v) { return fmt(v); } }
          }
        }
      }
    });

    // Build color legend
    if (sourcesLegend) {
      sourcesLegend.style.display = 'flex';
      sourcesLegend.style.flexWrap = 'wrap';
      sourcesLegend.style.gap = '10px';
      sourcesLegend.style.justifyContent = 'center';
      sourcesLegend.innerHTML = '';
      built.datasets.forEach(function(ds) {
        var item = document.createElement('span');
        item.style.display = 'inline-flex';
        item.style.alignItems = 'center';
        item.style.gap = '5px';
        item.style.fontSize = '11px';
        item.style.fontFamily = 'var(--mono)';
        item.style.color = '#aaa';
        var dot = document.createElement('span');
        dot.style.width = '10px';
        dot.style.height = '10px';
        dot.style.borderRadius = '2px';
        dot.style.background = ds.backgroundColor;
        item.appendChild(dot);
        item.appendChild(document.createTextNode(ds.label));
        sourcesLegend.appendChild(item);
      });
    }
  }

  function renderActivity(rows) {
    if (!activityCanvas) return;
    // Si es sources mode, redirigir a renderSourcesChart
    if (activityMetric === 'sources') {
      if (sourcesLastData) { renderSourcesChart(sourcesLastData); }
      return;
    }

    sourcesLegend.style.display = 'none';
    var labels = rows.map(function(r) {
      var date = new Date(r.period + 'T00:00:00');
      var months = (window.SS_I18N ? window.SS_I18N.monthsShort() : ['ENE','FEB','MAR','ABR','MAY','JUN','JUL','AGO','SEP','OCT','NOV','DIC']);
      return String(date.getDate()).padStart(2, '0') + '/' + months[date.getMonth()];
    });
    var values = buildActivityDataset(rows, activityMetric);
    var peak = 0;
    var peakIndex = 0;
    values.forEach(function(v, i) {
      if (v >= peak) {
        peak = v;
        peakIndex = i;
      }
    });

    if (activityChart) activityChart.destroy();
    activityChart = new Chart(activityCanvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: labels,
        datasets: [{
          data: values,
          backgroundColor: values.map(function(_, i) { return i === peakIndex ? '#ff8904' : '#3a3a3a'; }),
          borderWidth: 0,
          barPercentage: 0.9,
          categoryPercentage: 0.96
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: function(ctx) { return activityLabel(activityMetric, ctx.parsed.y); }
            }
          }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: '#808080',
              maxTicksLimit: 8
            }
          },
          y: {
            grid: { color: 'rgba(255,255,255,0.08)' },
            ticks: {
              color: '#808080',
              callback: function(value) { return activityLabel(activityMetric, value); }
            }
          }
        }
      }
    });
  }

  // Fetch timeseries + sources in parallel
  var timeseriesPromise = fetch('/api/timeseries?range=all&bucket=week').then(function(r) { return r.json(); });
  var sourcesPromise = fetch('/api/timeseries/sources?range=all&bucket=week').then(function(r) { return r.json(); });

  Promise.all([timeseriesPromise, sourcesPromise]).then(function(results) {
    var rows = results[0];
    var sourceRows = results[1];

    var last52 = rows.slice(-52);
    // Also slice sources to last 52 weeks
    var periods52 = last52.map(function(r) { return r.period; });
    var last52Sources = sourceRows.filter(function(r) { return periods52.indexOf(r.period) !== -1; });
    sourcesLastData = last52Sources;

    function getPeak(metric) {
      if (metric === 'sources') return '';
      var values = buildActivityDataset(last52, metric);
      var peak = 0;
      values.forEach(function(v) { if (v > peak) peak = v; });
      return peak;
    }
    document.getElementById('activity-peak-tokens').textContent = fmt(getPeak('tokens'));
    document.getElementById('activity-peak-cost').textContent = fmtCost(getPeak('cost'));
    document.getElementById('activity-peak-sessions').textContent = fmt(getPeak('sessions'));
    renderActivity(last52);

    var tabs = document.querySelectorAll('.activity-tab');
    tabs.forEach(function(tab) {
      tab.addEventListener('click', function() {
        activityMetric = tab.getAttribute('data-metric');
        tabs.forEach(function(t) {
          t.removeAttribute('data-active');
          t.setAttribute('aria-selected', 'false');
        });
        tab.setAttribute('data-active', 'true');
        tab.setAttribute('aria-selected', 'true');

        if (activityMetric === 'sources') {
          renderSourcesChart(sourcesLastData);
        } else {
          renderActivity(last52);
        }
      });
    });
  });

  // --- Token Cost ---
  var tokenCostData = null;
  var tokenCostSort = 'price';

  function renderTokenCost() {
    var list = document.getElementById('token-cost-list');
    if (!list || !tokenCostData) return;
    list.innerHTML = '';

    var models = tokenCostData.models.slice();
    models.sort(function(a, b) {
      if (tokenCostSort === 'tokens') return (b.total_tokens || 0) - (a.total_tokens || 0);
      return (b.price_per_1m || 0) - (a.price_per_1m || 0);
    });

    var refMax = tokenCostSort === 'tokens'
      ? (models.length ? Math.max.apply(null, models.map(function(m) { return m.total_tokens || 0; })) : 1)
      : (models.length ? Math.max.apply(null, models.map(function(m) { return m.price_per_1m || 0; })) : 1);

    models.forEach(function(m, i) {
      var val = tokenCostSort === 'tokens' ? (m.total_tokens || 0) : (m.price_per_1m || 0);
      var pct = refMax > 0 ? (val / refMax * 100).toFixed(0) : 0;
      var color = BAR_COLORS[i % BAR_COLORS.length];
      var row = document.createElement('div');
      row.className = 'token-row';
      row.innerHTML =
        '<span class="token-row-name">' + m.model + '</span>' +
        '<div class="metric-bar"><div class="metric-bar-fill" style="width:' + pct + '%;background:' + color + '"></div></div>' +
        '<span class="token-row-value">' + fmtCost(m.price_per_1m) + '</span>' +
        '<span class="token-row-tokens">' + fmt(m.total_tokens) + '</span>';
      list.appendChild(row);
    });
  }

  fetch('/api/token-cost')
    .then(function(r) { return r.json(); })
    .then(function(data) {
      document.getElementById('overall-price-per-1m').textContent = fmtCost(data.overall.price_per_1m);
      document.getElementById('token-total-tokens').textContent = fmt(data.overall.total_tokens);
      tokenCostData = data;
      data.models.forEach(function(m) {
        tokenPriceByModel[m.model] = Number(m.price_per_1m || 0);
      });
      renderTokenCost();
      refreshModelPrices();

      var sortBtns = document.querySelectorAll('.sort-btn');
      sortBtns.forEach(function(btn) {
        btn.addEventListener('click', function() {
          tokenCostSort = btn.getAttribute('data-sort');
          sortBtns.forEach(function(b) {
            b.removeAttribute('data-active');
            b.setAttribute('aria-pressed', 'false');
          });
          btn.setAttribute('data-active', 'true');
          btn.setAttribute('aria-pressed', 'true');
          renderTokenCost();
        });
      });
    });

  // --- Cache Ratio ---
  fetch('/api/cache-ratio')
    .then(function(r) { return r.json(); })
    .then(function(data) {
      document.getElementById('overall-cache-ratio').textContent = fmtPct(data.overall.ratio);
      document.getElementById('overall-cached').textContent = fmt(data.overall.cached);
      document.getElementById('overall-uncached').textContent = fmt(data.overall.uncached);
      document.getElementById('overall-total-input').textContent = fmt(data.overall.cached + data.overall.uncached);

      var list = document.getElementById('cache-ratio-list');
      if (!list) return;
      list.innerHTML = '';

      data.models.forEach(function(m, i) {
        var left = m.ratio;
        var row = document.createElement('div');
        row.className = 'cache-row';
        row.innerHTML =
          '<span class="cache-rank">' + String(i + 1).padStart(2, '0') + '</span>' +
          '<span class="cache-name">' + m.model + '</span>' +
          '<div class="cache-bar-wrap">' +
            '<div class="cache-bar"><div class="cache-marker" style="left:calc(' + left + '% - 3.5px)"></div></div>' +
            '<span class="cache-value">' + fmtPct(m.ratio) + '</span>' +
          '</div>';
        list.appendChild(row);
      });
    });
}

// --- Sessions page ---
if (document.getElementById('sessions-tbody')) {
  var offset = 0;
  var limit = 50;
  var sourceFilter = '';

  function loadSessions() {
    var tbody = document.getElementById('sessions-tbody');
    tbody.innerHTML = '<tr><td colspan="10" class="loading-row">Cargando...</td></tr>';
    var url = '/api/sessions?limit=' + limit + '&offset=' + offset;
    if (sourceFilter) url += '&source=' + sourceFilter;

    fetch(url)
      .then(function(r) { return r.json(); })
      .then(function(data) {
        tbody.innerHTML = '';
        var total = data.total;
        document.getElementById('total-sessions-label').textContent = total;
        document.getElementById('page-num').textContent = Math.floor(offset / limit) + 1;
        document.getElementById('prev-page').disabled = offset <= 0;
        document.getElementById('next-page').disabled = (offset + limit) >= total;

        if (data.sessions.length === 0) {
          tbody.innerHTML = '<tr><td colspan="10" class="loading-row">Sin resultados</td></tr>';
          return;
        }

        data.sessions.forEach(function(s) {
          var tr = document.createElement('tr');
          var totalT = s.total_tokens != null
            ? Number(s.total_tokens || 0)
            : (s.input_tokens || 0) + (s.output_tokens || 0) + (s.cache_tokens || 0);
          var inputT = s.input_tokens_uncached != null
            ? Number(s.input_tokens_uncached || 0)
            : Number(s.input_tokens || 0);
          var cacheInputT = s.cache_input_tokens != null
            ? Number(s.cache_input_tokens || 0)
            : Number(s.cache_tokens || 0);
          tr.innerHTML =
            '<td title="' + (s.id || '') + '">' + (s.id ? s.id.slice(0, 24) + '...' : '—') + '</td>' +
            '<td>' + fmtDateTimeArt(s.timestamp, s.date) + '</td>' +
            '<td>' + (s.source || '—') + '</td>' +
            '<td class="num">' + fmt(s.requests) + '</td>' +
            '<td class="num">' + fmt(inputT) + '</td>' +
            '<td class="num">' + fmt(s.output_tokens) + '</td>' +
            '<td class="num">' + fmt(cacheInputT) + '</td>' +
            '<td class="num">' + fmt(s.input_tokens) + '</td>' +
            '<td class="num">' + fmt(totalT) + '</td>' +
            '<td class="num">' + fmtCost(s.cost) + '</td>';
          tbody.appendChild(tr);
        });
      })
      .catch(function() {
        tbody.innerHTML = '<tr><td colspan="10" class="loading-row">Error al cargar</td></tr>';
      });
  }

  document.getElementById('prev-page').addEventListener('click', function() {
    if (offset > 0) { offset -= limit; loadSessions(); }
  });
  document.getElementById('next-page').addEventListener('click', function() {
    offset += limit; loadSessions();
  });
  document.getElementById('source-filter').addEventListener('change', function(e) {
    sourceFilter = e.target.value; offset = 0; loadSessions();
  });
  loadSessions();
}

// --- Models page with sort + edit button ---
if (document.getElementById('models-tbody')) {
  var MODEL_COLORS = ['#ff8904','#ffb900','#00bc7d','#00d3f2','#51a2ff','#7c86ff','#ed6aff','#ff5e5e','#9ae600','#c77dff','#ffd23f','#00d5be','#a684ff','#f15bb5','#7fb069','#ff073a','#0eb7c0','#b8d12a','#ff6b9d','#8b5cf6'];
  var modelPrices = {};
  var modelsData = [];
  var sortField = 'cost';
  var sortDir = -1; // -1 = desc

  function loadModelPrices() {
    return fetch('/api/model-prices')
      .then(function(r) { return r.json(); })
      .then(function(data) {
        modelPrices = {};
        data.forEach(function(p) { modelPrices[p.model] = p; });
      });
  }

  function escHtml(s) {
    var d = document.createElement('div');
    d.textContent = s;
    return d.innerHTML;
  }

  function modelSortCompare(a, b) {
    var av, bv;
    if (sortField === 'name') {
      av = (a.model || '').toLowerCase();
      bv = (b.model || '').toLowerCase();
      return av < bv ? -sortDir : av > bv ? sortDir : 0;
    }
    if (sortField === 'total') {
      av = modelTotalTokens(a);
      bv = modelTotalTokens(b);
    } else if (sortField === 'requests') {
      av = a.requests || 0;
      bv = b.requests || 0;
    } else {
      av = a.cost || 0;
      bv = b.cost || 0;
    }
    return av < bv ? -sortDir : av > bv ? sortDir : 0;
  }

  function modelTotalTokens(model) {
    if (model && model.billable_tokens != null) return Number(model.billable_tokens) || 0;
    return (model.input_tokens || 0) + (model.output_tokens || 0) + (model.cache_tokens || 0);
  }

  function modelInputTokens(model) {
    if (model && model.input_tokens_uncached != null) return Number(model.input_tokens_uncached) || 0;
    return Number(model && model.input_tokens || 0);
  }

  function modelCacheInputTokens(model) {
    if (model && model.cache_input_tokens != null) return Number(model.cache_input_tokens) || 0;
    return Number(model && model.cache_tokens || 0);
  }

  function renderModels() {
    var sorted = modelsData.slice().sort(modelSortCompare);
    var tbody = document.getElementById('models-tbody');
    tbody.innerHTML = '';
    sorted.forEach(function(m, i) {
      var totalT = modelTotalTokens(m);
      var price = modelPrices[m.model] || {};
      // Pendiente (0/0/0): mostrar "—" en vez de 0.0000; editar arranca vacío.
      var inpPrice = price.pending ? null : price.input;
      var outPrice = price.pending ? null : price.output;
      var cachePrice = price.pending ? null : price.cache;
      var hasPrice = modelPrices.hasOwnProperty(m.model);
      var colorIdx = i % MODEL_COLORS.length;
      var dotColor = MODEL_COLORS[colorIdx];

      var tr = document.createElement('tr');
      tr.setAttribute('data-model', m.model);
      var pendingBadge = '';
      if (price.pending) {
        pendingBadge = ' <span class="price-pending-badge" style="display:inline-block;margin-left:6px;padding:0 5px;border-radius:3px;font-size:9px;letter-spacing:.03em;vertical-align:middle;background:rgba(255,137,4,.12);border:1px solid rgba(255,137,4,.35);color:#ffb054;" title="Precio sin confirmar (0/0/0): el rec&aacute;lculo lo salta y factura $0 hasta que se cargue el precio real o se confirme gratis">' + (window.SS_I18N ? window.SS_I18N.t('dyn.price_pending_badge') : 'pendiente') + '</span>';
      }
      tr.innerHTML =
        '<td class="num"><span class="rank' + (i < 3 ? ' top-3' : '') + '">' + (i + 1) + '</span></td>' +
        '<td><span class="model-color-dot" style="background:' + dotColor + '"></span><span class="model-name">' + escHtml(m.model) + '</span>' + pendingBadge + '</td>' +
        '<td class="num">' + fmt(m.requests) + '</td>' +
        '<td class="num col-input">' + fmt(modelInputTokens(m)) + '</td>' +
        '<td class="num col-output">' + fmt(m.output_tokens) + '</td>' +
        '<td class="num col-cache">' + fmt(modelCacheInputTokens(m)) + '</td>' +
        '<td class="num col-total">' + fmt(totalT) + '</td>' +
        '<td class="num col-cost">' + fmtCost(m.cost) + '</td>' +
        '<td class="num price-cell">' + formatPriceDisplay(inpPrice) + '</td>' +
        '<td class="num price-cell">' + formatPriceDisplay(outPrice) + '</td>' +
        '<td class="num price-cell">' + formatPriceDisplay(cachePrice) + '</td>' +
        '<td class="action-cell"><button type="button" class="btn-edit" data-action="edit">Editar</button></td>';
      tbody.appendChild(tr);
    });

    tbody.querySelectorAll('.btn-edit').forEach(function(btn) {
      btn.addEventListener('click', onEditClick);
    });
  }

  function formatPriceDisplay(val) {
    if (val == null) return '<span class="no-price">—</span>';
    return '<span class="price-value">' + val.toFixed(4) + '</span>';
  }

  function onEditClick(e) {
    var btn = e.target;
    var tr = btn.closest('tr');
    var model = tr.getAttribute('data-model');
    var price = modelPrices[model] || {};
    var origInp = price.input != null ? price.input.toString() : '';
    var origOut = price.output != null ? price.output.toString() : '';
    var origCache = price.cache != null ? price.cache.toString() : '';

    var cells = tr.querySelectorAll('.price-cell');
    cells.forEach(function(td, idx) {
      var field = idx === 0 ? 'input' : (idx === 1 ? 'output' : 'cache');
      var origVal = idx === 0 ? origInp : (idx === 1 ? origOut : origCache);
      td.innerHTML = '<span class="editable-price" contenteditable="true" data-field="' + field + '" data-original="' + origVal + '">' + (origVal || '') + '</span>';
      td.classList.add('price-cell-editing');
    });

    btn.textContent = 'Guardar';
    btn.setAttribute('data-action', 'save');
    btn.classList.remove('btn-edit');
    btn.classList.add('btn-save');

    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn-cancel';
    cancelBtn.textContent = 'Cancelar';
    cancelBtn.addEventListener('click', function() { onCancelEdit(tr, model); });
    btn.parentElement.appendChild(cancelBtn);

    btn.removeEventListener('click', onEditClick);
    btn.addEventListener('click', function() { onSaveRow(tr, model); });
  }

  function onCancelEdit(tr, model) {
    var price = modelPrices[model] || {};
    var cells = tr.querySelectorAll('.price-cell');
    cells[0].innerHTML = formatPriceDisplay(price.input);
    cells[1].innerHTML = formatPriceDisplay(price.output);
    cells[2].innerHTML = formatPriceDisplay(price.cache);
    cells.forEach(function(td) { td.classList.remove('price-cell-editing'); });

    var actionCell = tr.querySelector('.action-cell');
    var saveBtn = actionCell.querySelector('.btn-save');
    var cancelBtn = actionCell.querySelector('.btn-cancel');
    if (cancelBtn) cancelBtn.remove();
    if (saveBtn) {
      saveBtn.textContent = 'Editar';
      saveBtn.setAttribute('data-action', 'edit');
      saveBtn.classList.remove('btn-save');
      saveBtn.classList.add('btn-edit');
      saveBtn.removeEventListener('click', onSaveRow);
      saveBtn.addEventListener('click', onEditClick);
    }
  }

  function onSaveRow(tr, model) {
    var cells = tr.querySelectorAll('.price-cell');
    var fields = ['input', 'output', 'cache'];
    var originals = {};
    var newValues = {};
    var hasChanges = false;

    var price = modelPrices[model] || {};
    originals.input = price.input != null ? price.input.toString() : '';
    originals.output = price.output != null ? price.output.toString() : '';
    originals.cache = price.cache != null ? price.cache.toString() : '';

    cells.forEach(function(td, idx) {
      var el = td.querySelector('.editable-price');
      var field = fields[idx];
      var raw = el.textContent.trim();
      var orig = el.getAttribute('data-original');
      newValues[field] = raw;
      if (raw !== orig) hasChanges = true;
    });

    if (!hasChanges) {
      onCancelEdit(tr, model);
      return;
    }

    var actionCell = tr.querySelector('.action-cell');
    var saveBtn = actionCell.querySelector('.btn-save');
    var cancelBtn = actionCell.querySelector('.btn-cancel');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Guardando...';

    var promises = [];
    fields.forEach(function(field) {
      var raw = newValues[field];
      var orig = originals[field];
      if (raw === orig) return;
      var value = raw !== '' ? parseFloat(raw) : null;
      if (raw !== '' && (isNaN(value) || value < 0)) {
        showSaveFeedback(cells[fields.indexOf(field)], 'invalid', window.SS_I18N ? window.SS_I18N.t('dyn.invalid_number') : 'Número inválido');
        return;
      }
      promises.push(
        fetch('/api/model-prices/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: model, field: field, value: value })
        }).then(function(r) { return r.json(); })
      );
    });

    if (promises.length === 0) {
      onCancelEdit(tr, model);
      return;
    }

    Promise.all(promises).then(function(results) {
      var allOk = results.every(function(r) { return r.success; });
      if (allOk) {
        fields.forEach(function(field) {
          var raw = newValues[field];
          if (raw !== originals[field]) {
            if (!modelPrices[model]) modelPrices[model] = { model: model };
            modelPrices[model][field] = raw !== '' ? parseFloat(raw) : null;
          }
        });
        onCancelEdit(tr, model);

        // Guardar precio NO recalcula el histórico: el recálculo es una acción
        // aparte, con preview y confirmación (botón "Recalcular costos").
        var badge = document.getElementById('save-global-badge');
        if (badge) { badge.textContent = '✓ guardado — historial sin recalcular'; badge.style.display = 'inline'; badge.style.color = 'var(--stats-accent-text)'; }
        fetch('/api/models?limit=200')
          .then(function(r) { return r.json(); })
          .then(function(data) {
            modelsData = data;
            renderModels();
            setTimeout(function() { if (badge) badge.style.display = 'none'; }, 3000);
          })
          .catch(function() {
            setTimeout(function() { if (badge) badge.style.display = 'none'; }, 3000);
          });
      } else {
        var err = results.find(function(r) { return !r.success; });
        showSaveFeedback(cells[0], 'error', 'Error: ' + (err ? err.error : 'desconocido'));
        saveBtn.disabled = false;
        saveBtn.textContent = 'Guardar';
      }
    }).catch(function() {
      showSaveFeedback(cells[0], 'error', 'Error de red');
      saveBtn.disabled = false;
      saveBtn.textContent = 'Guardar';
    });
  }

  function showSaveFeedback(td, type, msg) {
    var existing = td.querySelector('.save-feedback');
    if (existing) existing.remove();
    var fb = document.createElement('span');
    fb.className = 'save-feedback save-feedback--' + type;
    fb.textContent = msg;
    td.style.position = 'relative';
    td.appendChild(fb);
    setTimeout(function() { fb.remove(); }, 2500);
  }

  // Sort controls
  document.querySelectorAll('.sort-btn[data-sort]').forEach(function(btn) {
    btn.addEventListener('click', function() {
      var field = btn.getAttribute('data-sort');
      if (sortField === field) {
        sortDir = sortDir === -1 ? 1 : -1;
      } else {
        sortField = field;
        sortDir = field === 'name' ? 1 : -1;
      }
      document.querySelectorAll('.sort-btn[data-sort]').forEach(function(b) {
        b.removeAttribute('data-active');
        b.setAttribute('aria-pressed', 'false');
      });
      btn.setAttribute('data-active', 'true');
      btn.setAttribute('aria-pressed', 'true');
      var dirBtn = document.querySelector('.sort-btn[data-sort-dir]');
      if (dirBtn) {
        dirBtn.textContent = sortDir === -1 ? '↓' : '↑';
        dirBtn.setAttribute('data-active', 'true');
        dirBtn.setAttribute('aria-pressed', 'true');
      }
      renderModels();
    });
  });

  var dirBtnEl = document.querySelector('.sort-btn[data-sort-dir]');
  if (dirBtnEl) {
    dirBtnEl.addEventListener('click', function() {
      sortDir = sortDir === -1 ? 1 : -1;
      this.textContent = sortDir === -1 ? '↓' : '↑';
      renderModels();
    });
  }

  Promise.all([
    fetch('/api/models?limit=200').then(function(r) { return r.json(); }),
    loadModelPrices()
  ]).then(function(results) {
    modelsData = results[0];
    renderModels();
  });

}

// --- Recalculate historical costs button (preview -> confirm -> apply) ---
if (document.getElementById('recalc-historical-btn')) {
  document.getElementById('recalc-historical-btn').addEventListener('click', function() {
    var btn = this;
    var badge = document.getElementById('recalc-badge');
    btn.disabled = true;
    btn.textContent = 'Previsualizando...';
    badge.style.display = 'inline';
    badge.textContent = '⌛';
    badge.style.color = 'var(--stats-faint)';

    fetch('/api/model-prices/recalculate')
      .then(function(r) { return r.json(); })
      .then(function(preview) {
        if (!preview.success) {
          badge.textContent = 'Error: ' + (preview.error || 'desconocido');
          badge.style.color = 'var(--stats-neg)';
          btn.disabled = false;
          btn.textContent = window.SS_I18N ? window.SS_I18N.t('mod.recalc') : 'Recalcular costos históricos';
          setTimeout(function() { badge.style.display = 'none'; }, 4000);
          return null;
        }
        if (!preview.updated) {
          badge.textContent = '✓ Sin cambios (todo ya coincide)';
          badge.style.color = 'var(--stats-pos)';
          btn.disabled = false;
          btn.textContent = window.SS_I18N ? window.SS_I18N.t('mod.recalc') : 'Recalcular costos históricos';
          setTimeout(function() { badge.style.display = 'none'; }, 4000);
          return null;
        }
        var lines = [
          'Filas a recalcular: ' + preview.updated,
          'Delta model_usage: ' + (preview.total_delta >= 0 ? '+$' : '-$') + Math.abs(preview.total_delta).toFixed(2),
          'Delta sessions: ' + (preview.session_total_delta >= 0 ? '+$' : '-$') + Math.abs(preview.session_total_delta).toFixed(2)
        ];
        if (preview.skipped_reported) {
          lines.push('Saltadas (costo facturado Claude): ' + preview.skipped_reported);
        }
        if (preview.skipped_zero_price && preview.skipped_zero_price.length) {
          lines.push('Pendientes de precio (se saltan): ' + preview.skipped_zero_price.slice(0, 6).join(', ') + (preview.skipped_zero_price.length > 6 ? '…' : ''));
        }
        lines.push('¿Aplicar el recálculo?');
        var ok = window.confirm(lines.join('\n'));
        if (!ok) {
          badge.textContent = 'Recálculo cancelado (nada escrito)';
          badge.style.color = 'var(--stats-faint)';
          btn.disabled = false;
          btn.textContent = window.SS_I18N ? window.SS_I18N.t('mod.recalc') : 'Recalcular costos históricos';
          setTimeout(function() { badge.style.display = 'none'; }, 4000);
          return null;
        }
        badge.textContent = '⌛';
        badge.style.color = 'var(--stats-faint)';
        btn.textContent = 'Recalculando...';
        return fetch('/api/model-prices/recalculate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirm: true })
        }).then(function(r) { return r.json(); });
      })
      .then(function(data) {
        if (!data) return;
        if (data.success) {
          badge.textContent = '✓ ' + data.updated + ' costos recalculados (' + (data.total_delta >= 0 ? '+$' : '-$') + Math.abs(data.total_delta).toFixed(2) + ')';
          badge.style.color = 'var(--stats-pos)';
          return fetch('/api/models?limit=200')
            .then(function(r) { return r.json(); })
            .then(function(d) { modelsData = d; renderModels(); })
            .catch(function() {});
        } else {
          badge.textContent = 'Error: ' + (data.error || 'desconocido');
          badge.style.color = 'var(--stats-neg)';
        }
      })
      .catch(function() {
        badge.textContent = 'Error de red';
        badge.style.color = 'var(--stats-neg)';
      })
      .then(function() {
        btn.disabled = false;
        btn.textContent = window.SS_I18N ? window.SS_I18N.t('mod.recalc') : 'Recalcular costos históricos';
        setTimeout(function() { if (badge) badge.style.display = 'none'; }, 5000);
      });
  });
}
// --- Subscription estimate table with calculator & sorting (standalone block) ---
if (document.getElementById('subscription-tbody')) {
  var subSection = document.getElementById('subscription-section');
  var subTbody = document.getElementById('subscription-tbody');
  var subData = null;  // raw server data
  var subModels = [];  // computed models (after calculator adjustments)
  var dismissedModels = [];  // models dismissed from comparator (resets on model change)
  var subSortField = 'cost_sub';
  var subSortDir = 1;  // 1=asc (cheapest first), -1=desc

  function subSortCompare(a, b) {
    var av, bv;
    if (subSortField === 'name') {
      av = (a.model || '').toLowerCase();
      bv = (b.model || '').toLowerCase();
      return av < bv ? -subSortDir : av > bv ? subSortDir : 0;
    }
    if (subSortField === 'cost_sub') {
      av = a.cost_sub != null ? a.cost_sub : 999;
      bv = b.cost_sub != null ? b.cost_sub : 999;
    } else if (subSortField === 'savings') {
      av = a.savings_pct != null ? a.savings_pct : -1;
      bv = b.savings_pct != null ? b.savings_pct : -1;
    } else if (subSortField === 'tokens') {
      av = a.tokens || 0;
      bv = b.tokens || 0;
    } else if (subSortField === 'cost_api') {
      av = a.cost_api != null ? a.cost_api : 999;
      bv = b.cost_api != null ? b.cost_api : 999;
    }
    return av < bv ? -subSortDir : av > bv ? subSortDir : 0;
  }

  function subApplyCalculator() {
    if (!subData || !subData.models) return;

    var codexCost = parseFloat(document.getElementById('calc-codex-cost').value) || 20;
    var ocgCost = parseFloat(document.getElementById('calc-ocg-cost').value) || 10;
    var ocgCredit = parseFloat(document.getElementById('calc-ocg-credit').value) || 60;
    var ocgMultiplier = ocgCost > 0 ? ocgCredit / ocgCost : 6;

    subModels = subData.models.map(function(m) {
      var item = Object.assign({}, m);

      // For Codex models, keep server's cost_sub and update plan label
      if (item.plan && item.plan.indexOf('Codex') !== -1) {
        item.plan = 'Codex ($' + codexCost.toFixed(0) + '/mes)';
      } else if (item.plan && item.plan.indexOf('OpenCode Go') !== -1) {
        // OCG models: divide by multiplier
        item.cost_sub = item.cost_api / ocgMultiplier;
        item.multiplier = ocgMultiplier;
        item.plan = 'OpenCode Go ($' + ocgCost.toFixed(0) + ' → $' + ocgCredit.toFixed(0) + ')';
      }

      // Recalculate savings_pct
      if (item.cost_sub != null && item.cost_api > 0) {
        item.savings_pct = Math.round((1 - item.cost_sub / item.cost_api) * 100);
      }

      return item;
    });

    subRenderTable();
  }

  function subRenderTable() {
    if (!subTbody) return;

    var sorted = subModels.slice().sort(subSortCompare);
    subTbody.innerHTML = '';

    sorted.forEach(function(m, i) {
      var tr = document.createElement('tr');

      var costSubTxt = m.cost_sub != null ? '$' + m.cost_sub.toFixed(4) : '—';
      var planTxt = m.plan || '—';
      var vsTxt = m.vs_gpt54 || '—';
      var savingsTxt = '—';
      var savingsClass = '';

      if (m.savings_pct != null) {
        savingsTxt = m.savings_pct.toFixed(0) + '%';
        savingsClass = m.savings_pct > 50 ? ' saving-high' : (m.savings_pct > 20 ? ' saving-med' : '');
      }

      var vsClass = '';
      if (m.vs_gpt54 && window.SS_I18N && m.vs_gpt54.indexOf(window.SS_I18N.t('dyn.more_cheap')) !== -1) {
        vsClass = ' cheaper';
      } else if (m.vs_gpt54 && m.vs_gpt54.indexOf('barato') !== -1) {
        vsClass = ' cheaper';
      } else if (m.vs_gpt54 && window.SS_I18N && m.vs_gpt54.indexOf(window.SS_I18N.t('dyn.more_expensive')) !== -1) {
        vsClass = ' pricier';
      } else if (m.vs_gpt54 && m.vs_gpt54.indexOf('caro') !== -1) {
        vsClass = ' pricier';
      }

      tr.innerHTML =
        '<td class="num"><span class="rank' + (i < 3 ? ' top-3' : '') + '">' + (i + 1) + '</span></td>' +
        '<td><span class="model-name">' + m.model + '</span></td>' +
        '<td class="num">' + fmt(m.tokens) + '</td>' +
        '<td class="num">' + fmtCost(m.cost_api) + '</td>' +
        '<td>' + planTxt + '</td>' +
        '<td class="num' + (m.cost_sub != null ? ' cost-sub' : '') + '">' + costSubTxt + '</td>' +
        '<td class="num' + savingsClass + '">' + savingsTxt + '</td>' +
        '<td class="num' + vsClass + '">' + vsTxt + '</td>';

      subTbody.appendChild(tr);
    });
  }

  fetch('/api/subscription-estimate')
    .then(function(r) { return r.json(); })
    .then(function(data) {
      if (!data.models || data.models.length === 0) {
        if (subSection) subSection.style.display = 'none';
        return;
      }
      subData = data;

      // Populate reference model selector with GPT models only
      var refSelect = document.getElementById('calc-ref-model');
      var refCostInput = document.getElementById('calc-ref-cost');
      var refColHeader = document.getElementById('ref-col-header');

      var gptModels = subData.models.filter(function(m) {
        return m.plan && m.model.toLowerCase().indexOf('gpt') !== -1;
      });
      gptModels.sort(function(a, b) { return (a.model < b.model ? -1 : 1); });

      if (refSelect) {
        refSelect.innerHTML = '<option value="">— Seleccionar —</option>';
        gptModels.forEach(function(m) {
          var opt = document.createElement('option');
          opt.value = m.model;
          opt.textContent = m.model + ' — $' + (m.cost_sub != null ? m.cost_sub.toFixed(4) : '?') + '/1M';
          refSelect.appendChild(opt);
        });

        // Select gpt-5.4 by default if available
        var defaultRef = 'gpt-5.4';
        for (var i = 0; i < gptModels.length; i++) {
          if (gptModels[i].model === defaultRef) {
            refSelect.value = defaultRef;
            break;
          }
        }
        // If no gpt-5.4, select first available
        if (!refSelect.value && gptModels.length > 0) {
          refSelect.value = gptModels[0].model;
        }
      }

      // Get the currently selected reference model data
      function getRefModel() {
        var val = refSelect ? refSelect.value : '';
        for (var i = 0; i < gptModels.length; i++) {
          if (gptModels[i].model === val) return gptModels[i];
        }
        return null;
      }

      function formatComparisonCost(value) {
        return Number.isFinite(value) ? '$' + value.toFixed(4) + '/M' : '—';
      }

      function createComparisonMetric(label, value) {
        var metric = document.createElement('div');
        metric.className = 'mobile-cost-metric';
        var metricLabel = document.createElement('span');
        metricLabel.className = 'mobile-cost-metric-label';
        metricLabel.textContent = label;
        var metricValue = document.createElement('strong');
        metricValue.className = 'mobile-cost-metric-value';
        metricValue.textContent = value;
        metric.appendChild(metricLabel);
        metric.appendChild(metricValue);
        return metric;
      }

      function renderNeighborList(container, items, selectedCost, relation, onDismiss) {
        if (!container) return;
        container.innerHTML = '';
        if (!items.length) {
          var empty = document.createElement('div');
          empty.className = 'mobile-cost-empty';
          empty.textContent = window.SS_I18N ? window.SS_I18N.t('dyn.no_comparable') : 'No hay modelos comparables.';
          container.appendChild(empty);
          return;
        }

        items.forEach(function(item) {
          var row = document.createElement('div');
          row.className = 'mobile-cost-neighbor mobile-cost-neighbor-' + relation;

          var identity = document.createElement('div');
          identity.className = 'mobile-cost-neighbor-identity';
          var name = document.createElement('strong');
          name.className = 'mobile-cost-neighbor-name';
          name.textContent = displayModelName(item.model);
          identity.appendChild(name);
          if (item.pricePending) {
            var pending = document.createElement('span');
            pending.className = 'mobile-cost-pending';
            pending.textContent = window.SS_I18N ? window.SS_I18N.t('dyn.price_pending') : 'precio pendiente';
            identity.appendChild(pending);
          }

          var values = document.createElement('div');
          values.className = 'mobile-cost-neighbor-values';
          var cost = document.createElement('strong');
          cost.className = 'mobile-cost-neighbor-cost';
          cost.textContent = formatComparisonCost(item.comparisonCost);
          var ratio = relation === 'cheaper'
            ? selectedCost / item.comparisonCost
            : item.comparisonCost / selectedCost;
          var delta = document.createElement('span');
          delta.className = 'mobile-cost-neighbor-delta';
          delta.textContent = ratio.toFixed(1) + (window.SS_I18N ? window.SS_I18N.t(relation === 'cheaper' ? 'dyn.more_cheap' : 'dyn.more_expensive') : (relation === 'cheaper' ? '× más barato' : '× más caro'));
          var dismiss = document.createElement('span');
          dismiss.className = 'mobile-cost-neighbor-dismiss';
          dismiss.textContent = '✕';
          values.appendChild(cost);
          values.appendChild(delta);
          values.appendChild(dismiss);

          row.appendChild(identity);
          row.appendChild(values);
          if (onDismiss) {
            row.addEventListener('click', function() { onDismiss(item.model); });
          }
          container.appendChild(row);
        });
      }

      function renderMobileCostComparison(refModel) {
        var logic = window.CostosLogic;
        var selectedContainer = document.getElementById('mobile-cost-selected');
        if (!logic || !selectedContainer || !refModel) return;

        var currentCost = parseFloat(refCostInput ? refCostInput.value : 0);
        var dismissedSet = new Set(dismissedModels);
        var comparableModels = subModels.map(function(item) {
          var copy = Object.assign({}, item);
          if (copy.model === refModel.model && currentCost > 0) copy.cost_sub = currentCost;
          return copy;
        }).filter(function(item) { return !dismissedSet.has(item.model); });
        var comparison = logic.getCostNeighbors(comparableModels, refModel.model, 5);
        var selected = comparison.selected;
        if (!selected) {
          selectedContainer.innerHTML = '<div class="mobile-cost-empty">' + (window.SS_I18N ? window.SS_I18N.t('dyn.no_comparable_selected') : 'El modelo elegido no tiene un costo comparable.') + '</div>';
          return;
        }
        if (currentCost > 0 && !(Number(refModel.cost_sub) > 0)) {
          selected.pricePending = true;
          selected.comparisonSource = 'draft';
        }

        selectedContainer.innerHTML = '';
        var top = document.createElement('div');
        top.className = 'mobile-cost-selected-top';
        var selectedName = document.createElement('strong');
        selectedName.className = 'mobile-cost-selected-name';
        selectedName.textContent = displayModelName(selected.model);
        top.appendChild(selectedName);
        if (selected.pricePending) {
          var selectedPending = document.createElement('span');
          selectedPending.className = 'mobile-cost-pending';
          selectedPending.textContent = window.SS_I18N ? window.SS_I18N.t('dyn.price_pending') : 'precio pendiente';
          top.appendChild(selectedPending);
        }
        selectedContainer.appendChild(top);

        var apiCost = Number(selected.cost_api) || 0;
        var subscriptionCost = selected.comparisonCost;
        var savingsPct = apiCost > 0 ? (1 - subscriptionCost / apiCost) * 100 : 0;
        var multiplier = subscriptionCost > 0 ? apiCost / subscriptionCost : 0;

        var pct = parseFloat(document.getElementById('calc-codex-pct').value) || 0;
        var inpM = parseFloat(document.getElementById('calc-codex-in').value) || 0;
        var outM = parseFloat(document.getElementById('calc-codex-out').value) || 0;
        var cacheM = parseFloat(document.getElementById('calc-codex-cache').value) || 0;
        var usedM = inpM + outM + cacheM;
        var weekPct = pct / 100;
        var fullWindowM = weekPct > 0 ? usedM / weekPct : 0;
        var breakEven = logic.calculateBreakEven({
          monthlyPlanCost: parseFloat(document.getElementById('calc-codex-cost').value) || 0,
          apiCostPerMillion: apiCost,
          fullWindowTokensM: fullWindowM
        });

        var metrics = document.createElement('div');
        metrics.className = 'mobile-cost-metrics';
        metrics.appendChild(createComparisonMetric(window.SS_I18N ? window.SS_I18N.t('dyn.api_cost_metric') : 'Costo por API', formatComparisonCost(apiCost)));
        metrics.appendChild(createComparisonMetric(window.SS_I18N ? window.SS_I18N.t('dyn.eff_sub_metric') : 'Costo efectivo por suscripción', formatComparisonCost(subscriptionCost)));
        metrics.appendChild(createComparisonMetric(
          window.SS_I18N ? window.SS_I18N.t('dyn.difference') : 'Diferencia',
          savingsPct >= 0
            ? savingsPct.toFixed(1) + (window.SS_I18N ? window.SS_I18N.t('dyn.percent_less') : '% menos · ') + multiplier.toFixed(1) + '×'
            : Math.abs(savingsPct).toFixed(1) + (window.SS_I18N ? window.SS_I18N.t('dyn.percent_more') : '% más')
        ));
        metrics.appendChild(createComparisonMetric(
          window.SS_I18N ? window.SS_I18N.t('dyn.break_even') : 'Punto de equilibrio',
          breakEven
            ? fmtTokens(breakEven.tokensMillions * 1000000) + (breakEven.windowPercent !== null ? ' · ' + breakEven.windowPercent.toFixed(1) + '%' : '')
            : '—'
        ));
        selectedContainer.appendChild(metrics);

        function handleDismiss(model) {
          dismissedModels.push(model);
          renderMobileCostComparison(refModel);
        }

        renderNeighborList(document.getElementById('mobile-cost-cheaper'), comparison.cheaper, subscriptionCost, 'cheaper', handleDismiss);
        renderNeighborList(document.getElementById('mobile-cost-pricier'), comparison.pricier, subscriptionCost, 'pricier', handleDismiss);

        // Render divider row with selected model
        var divider = document.getElementById('mobile-cost-divider');
        if (divider) {
          divider.innerHTML = '';
          var divName = document.createElement('strong');
          divName.textContent = displayModelName(selected.model);
          var divCost = document.createElement('strong');
          divCost.textContent = formatComparisonCost(subscriptionCost);
          var divLabel = document.createElement('span');
          divLabel.textContent = window.SS_I18N ? window.SS_I18N.t('dyn.reference') : 'referencia';
          divider.appendChild(divName);
          divider.appendChild(divCost);
          divider.appendChild(divLabel);
        }

        // Restore button visibility
        var restoreBtn = document.getElementById('mobile-cost-restore');
        if (restoreBtn) {
          var dismissedCount = dismissedModels.length;
          if (dismissedCount > 0) {
            restoreBtn.style.display = '';
            restoreBtn.textContent = '↻ Restaurar ocultos (' + dismissedCount + ')';
            restoreBtn.onclick = function() {
              dismissedModels = [];
              renderMobileCostComparison(refModel);
            };
          } else {
            restoreBtn.style.display = 'none';
            restoreBtn.textContent = '↻ Restaurar';
          }
        }

        var count = document.getElementById('mobile-cost-count');
        if (count) count.textContent = (comparison.cheaper.length + 1 + comparison.pricier.length) + (window.SS_I18N ? window.SS_I18N.t('dyn.models_word') : ' modelos');
      }

      // Recalculate table with dynamic reference
      function recalcAll() {
        // Clear dismissals when reference changes
        dismissedModels = [];
        var refModel = getRefModel();
        var typedRefPrice = parseFloat(refCostInput ? refCostInput.value : 0);
        var fallbackRefPrice = refModel && refModel.plan && refModel.plan.indexOf('Codex') !== -1 && refModel.cost_api > 0
          ? refModel.cost_api / 20
          : 0;
        var refPrice = typedRefPrice > 0 ? typedRefPrice : (fallbackRefPrice || 0.0183);

        // Update header
        if (refColHeader) {
          refColHeader.textContent = refModel ? refModel.model : 'gpt-5.4';
        }

        // Update results header
        function setTxt(id, val) { var e = document.getElementById(id); if (e) e.textContent = val; }
        setTxt('res-ref-model-name', refModel ? refModel.model : '—');
        setTxt('res-ref-ppm', refModel
          ? (typedRefPrice > 0 ? '$' + typedRefPrice.toFixed(4) + '/1M' : '\u2014 (' + (window.SS_I18N ? window.SS_I18N.t('dyn.price_pending') : 'precio pendiente') + ')')
          : '—');

        // Recalculate vs_gpt54 for all models
        subData.models.forEach(function(m) {
          if (m.cost_sub != null) {
            var ratio = m.cost_sub / refPrice;
            if (ratio < 0.99) {
              m.vs_gpt54 = (1 / ratio).toFixed(1) + (window.SS_I18N ? window.SS_I18N.t('dyn.more_cheap') : '× más barato');
            } else if (ratio > 1.01) {
              m.vs_gpt54 = ratio.toFixed(1) + (window.SS_I18N ? window.SS_I18N.t('dyn.more_expensive') : '× más caro');
            } else {
              m.vs_gpt54 = '\u2014 (' + (window.SS_I18N ? window.SS_I18N.t('dyn.reference') : 'referencia') + ')';
            }
          } else {
            m.vs_gpt54 = '—';
          }
        });

        // Update plan labels with current reference model name
        subData.models.forEach(function(m) {
          if (m.plan && m.plan.indexOf('Codex') !== -1) {
            var codexCost = parseFloat(document.getElementById('calc-codex-cost').value) || 20;
            m.plan = 'Codex ($' + codexCost.toFixed(0) + '/mes)';
          }
        });

        subApplyCalculator();
        updateCodexUsageCalc();
        renderMobileCostComparison(refModel);
      }

      // Update Codex usage calculator
      function updateCodexUsageCalc() {
        var el = function(id) { return document.getElementById(id); };
        var planCost = parseFloat(el('calc-codex-cost').value) || 20;
        var pct = parseFloat(el('calc-codex-pct').value) || 0;
        var inpM = parseFloat(el('calc-codex-in').value) || 0;
        var outM = parseFloat(el('calc-codex-out').value) || 0;
        var cacheM = parseFloat(el('calc-codex-cache').value) || 0;
        var refModel = getRefModel();

        var usedM = inpM + outM + cacheM;
        var weekPct = pct / 100;

        var weekCost = weekPct > 0 ? (planCost / 4) * weekPct : 0;
        var monthCost = planCost;
        var weekFullM = weekPct > 0 ? usedM / weekPct : 0;
        var monthTokensM = weekFullM * 4;

        var effActual = usedM > 0 ? (weekCost / usedM) : 0;
        var effFull = monthTokensM > 0 ? (monthCost / monthTokensM) : 0;

        // API direct cost vs subscription cost for entered tokens
        var refSubPpm = refModel ? (refModel.cost_sub || 0) : (parseFloat(el('calc-ref-cost').value) || 0.0183);
        var refInputPrice = refModel ? refModel.input_price : null;
        var refOutputPrice = refModel ? refModel.output_price : null;
        var refCachePrice = refModel ? refModel.cache_price : null;

        var uncachedInpM = inpM;
        var apiWeekCost;
        if (refInputPrice != null && refOutputPrice != null) {
            uncachedInpM = cacheM >= inpM ? inpM : inpM - cacheM;
            apiWeekCost = uncachedInpM * refInputPrice + outM * refOutputPrice + cacheM * (refCachePrice || 0);
        } else {
            var fallbackPpm = refModel ? (refModel.cost_api || 0) : 0;
            apiWeekCost = usedM * fallbackPpm;
        }
        var effBillableM = uncachedInpM + outM + cacheM;
        var apiBlendedPpm = effBillableM > 0 ? apiWeekCost / effBillableM : 0;
        var subWeekCost = usedM * refSubPpm;
        var savingsWeek = apiWeekCost - subWeekCost;
        var savingsPct = apiWeekCost > 0 ? Math.round((1 - subWeekCost / apiWeekCost) * 100) : 0;

        function setTxt(id, val) { var e = el(id); if (e) e.textContent = val; }
        setTxt('res-ref-api-ppm', apiBlendedPpm > 0 ? '$' + apiBlendedPpm.toFixed(4) + '/1M' : '—');
        setTxt('res-codex-api-week', usedM > 0 ? '$' + apiWeekCost.toFixed(2) : '$—');
        setTxt('res-codex-savings-week', usedM > 0 ? (savingsPct >= 0 ? savingsPct + '% ($' + savingsWeek.toFixed(2) + ')' : '0% ($0)') : '—');
        setTxt('res-codex-week-tokens', weekFullM > 0 ? weekFullM.toFixed(1) + 'M' : '—');
        setTxt('res-codex-eff-full', monthTokensM > 0 ? '$' + effFull.toFixed(4) + '/1M' : '—');
      }

      // --- localStorage save/restore for calc-ref-cost only ---
      var STORAGE_KEY = 'session-stats-costos';

      function saveCalcState() {
        var el = document.getElementById('calc-ref-cost');
        if (!el || !el.id) return;
        var state = {};
        state[el.id] = el.value;
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch(e) {}
      }

      function restoreCalcState() {
        try {
          var raw = localStorage.getItem(STORAGE_KEY);
          if (!raw) return;
          var state = JSON.parse(raw);
          Object.keys(state).forEach(function(id) {
            if (id === 'calc-ref-cost') {
              var el = document.getElementById(id);
              if (el) el.value = state[id];
            }
          });
        } catch(e) {}
      }

      // Restore saved state BEFORE first calculation
      restoreCalcState();

      // When reference model changes
      if (refSelect) {
        refSelect.addEventListener('change', function() {
          var model = getRefModel();
          if (model) {
            // Auto-fill token fields
            document.getElementById('calc-codex-in').value = Math.round((model.input_tokens || 0) / 1e6);
            document.getElementById('calc-codex-out').value = Math.round((model.output_tokens || 0) / 1e6);
            document.getElementById('calc-codex-cache').value = Math.round((model.cache_tokens || 0) / 1e6);
            // Set reference cost from model's subscription price
            if (refCostInput && model.cost_sub != null) {
              refCostInput.value = model.cost_sub;
            }
          }
          recalcAll();
          });
      }

      // When reference cost is manually edited — solo localStorage
      if (refCostInput) {
        refCostInput.addEventListener('input', function() { recalcAll(); saveCalcState(); });
      }

      // Guardar button: persiste calc-ref-cost en el backend
      var saveBtn = document.getElementById('save-cost-btn');
      var saveBadge = document.getElementById('save-badge');
      if (saveBtn) {
        saveBtn.addEventListener('click', function() {
          var model = refSelect ? refSelect.value : '';
          var cost = parseFloat(refCostInput ? refCostInput.value : 0) || 0;
          if (!model) { alert(window.SS_I18N ? window.SS_I18N.t('dyn.select_ref_first') : 'Seleccioná un modelo de referencia primero.'); return; }
          fetch('/api/subscription-cost/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: model, cost_sub: cost })
          })
          .then(function(r) { return r.json(); })
          .then(function(data) {
            saveCalcState();
            if (data.success && subData && subData.models) {
              subData.models.forEach(function(item) {
                if (item.model === model) item.cost_sub = cost;
              });
              recalcAll();
            }
            if (data.success && saveBadge) {
              saveBadge.style.display = 'inline';
              setTimeout(function(){ saveBadge.style.display = 'none'; }, 3000);
            }
          })
          .catch(function(err) {
            console.error('Error saving cost:', err);
            alert((window.SS_I18N ? window.SS_I18N.t('dyn.save_error') : 'Error al guardar: ') + err.message);
          });
        });
      }

      // Wire up calculator inputs (plan cost and usage fields) — no auto-save
      var codexInputs = ['calc-codex-cost', 'calc-codex-pct', 'calc-codex-in', 'calc-codex-out', 'calc-codex-cache'];
      codexInputs.forEach(function(id) {
        var el = document.getElementById(id);
        if (el) el.addEventListener('input', function() { recalcAll(); });
      });

      // Wire up OCG inputs — no auto-save
      var ocgInputs = ['calc-ocg-cost', 'calc-ocg-credit'];
      ocgInputs.forEach(function(id) {
        var el = document.getElementById(id);
        if (el) el.addEventListener('input', function() { recalcAll(); });
      });

      // Initial calculation: cargar la muestra del modelo elegido sin persistir cambios
      if (refSelect && refSelect.value) {
        refSelect.dispatchEvent(new Event('change'));
      } else {
        recalcAll();
      }

      // Wire up sort buttons
      var sortBtns = document.querySelectorAll('[data-sub-sort], [data-sub-sort-dir]');
      sortBtns.forEach(function(btn) {
        btn.addEventListener('click', function() {
          var field = btn.getAttribute('data-sub-sort');
          if (field) {
            subSortField = field;
            sortBtns.forEach(function(b) {
              if (b.getAttribute('data-sub-sort')) {
                b.removeAttribute('data-active');
                b.setAttribute('aria-pressed', 'false');
              }
            });
            btn.setAttribute('data-active', 'true');
            btn.setAttribute('aria-pressed', 'true');
          } else {
            // toggle direction button
            subSortDir = subSortDir === 1 ? -1 : 1;
            btn.textContent = subSortDir === 1 ? '↑' : '↓';
            var allDir = document.querySelectorAll('[data-sub-sort-dir]');
            allDir.forEach(function(d) {
              d.setAttribute('data-active', 'true');
              d.setAttribute('aria-pressed', 'true');
            });
          }
          subRenderTable();
        });
      });
    })
    .catch(function(err) {
      console.error('subscription-estimate error:', err);
      if (subTbody) subTbody.innerHTML = '<tr><td colspan="8" class="loading-row">Error al cargar</td></tr>';
    });
}

// --- Responsive: hamburger toggle ---
var menuToggle = document.getElementById('menu-toggle');
var mainNav = document.getElementById('main-nav');
var navOverlay = document.getElementById('nav-overlay');

if (menuToggle && mainNav) {
  function closeMenu() {
    mainNav.classList.remove('is-open');
    if (navOverlay) navOverlay.classList.remove('is-visible');
    menuToggle.setAttribute('aria-expanded', 'false');
    document.body.style.overflow = '';
  }
  function openMenu() {
    mainNav.classList.add('is-open');
    if (navOverlay) navOverlay.classList.add('is-visible');
    menuToggle.setAttribute('aria-expanded', 'true');
    document.body.style.overflow = 'hidden';
  }
  menuToggle.addEventListener('click', function() {
    var isOpen = mainNav.classList.contains('is-open');
    isOpen ? closeMenu() : openMenu();
  });
  if (navOverlay) {
    navOverlay.addEventListener('click', closeMenu);
  }
  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && mainNav.classList.contains('is-open')) closeMenu();
  });
}

// --- Responsive: inject data-label on tables (sessions, models, costos) ---
function injectTableLabels() {
  var tables = document.querySelectorAll('.table-wrap table');
  tables.forEach(function(table) {
    var headers = [];
    table.querySelectorAll('thead th').forEach(function(th) {
      headers.push(th.textContent.trim());
    });
    if (headers.length === 0) return;
    table.querySelectorAll('tbody tr').forEach(function(tr) {
      tr.querySelectorAll('td').forEach(function(td, i) {
        if (i < headers.length && !td.getAttribute('data-label')) {
          td.setAttribute('data-label', headers[i]);
        }
      });
    });
  });
}
// Run once on load, then observe for dynamic content
injectTableLabels();
var tableObserver = new MutationObserver(function() { injectTableLabels(); });
document.querySelectorAll('.table-wrap').forEach(function(wrap) {
  tableObserver.observe(wrap, { childList: true, subtree: true });
});

// --- Responsive: inject data-label on today-model-row spans ---
function injectTodayModelLabels() {
  var T = window.SS_I18N ? window.SS_I18N.t : function(k) { return k; };
  var LABELS = {
    'today-model-rank': T('dyn.lbl_rank'),
    'today-model-name': T('dyn.lbl_model'),
    'today-model-reqs': T('dyn.lbl_requests'),
    'today-model-ioc i': T('dyn.lbl_input_nocache'),
    'today-model-ioc o': T('dyn.lbl_output'),
    'today-model-ioc c': T('dyn.lbl_cache_input'),
    'today-model-ioc cw': T('dyn.lbl_cache_write'),
    'today-model-cache-ratio': T('dyn.lbl_cache_pct'),
    'today-model-total': T('dyn.lbl_total'),
    'today-model-cost': T('dyn.lbl_cost'),
    'today-model-pct': T('dyn.lbl_pct')
  };
  document.querySelectorAll('.today-model-row').forEach(function(row) {
    row.querySelectorAll('span').forEach(function(span) {
      var cls = span.className;
      if (LABELS[cls] && !span.getAttribute('data-label')) {
        span.setAttribute('data-label', LABELS[cls]);
      }
    });
  });
}
injectTodayModelLabels();
var todayObserver = new MutationObserver(function() { injectTodayModelLabels(); });
var todayModelsEl = document.getElementById('today-models');
if (todayModelsEl) {
  todayObserver.observe(todayModelsEl, { childList: true, subtree: true });
}

// --- Scroll to top button ---
var scrollTopBtn = document.getElementById('scroll-top');
if (scrollTopBtn) {
  var scrollTicking = false;
  window.addEventListener('scroll', function() {
    if (!scrollTicking) {
      requestAnimationFrame(function() {
        scrollTopBtn.classList.toggle('is-visible', window.scrollY > 300);
        scrollTicking = false;
      });
      scrollTicking = true;
    }
  }, { passive: true });
  scrollTopBtn.addEventListener('click', function() {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

})();
