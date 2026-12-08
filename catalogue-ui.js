'use strict';
(() => {
  const $ = id => document.getElementById(id);
  let catalogue = [];
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  function render() {
    const host = $('bot-catalogue-grid');
    if (!host) return;
    const query = ($('catalogue-search')?.value || '').trim().toLowerCase();
    const matches = catalogue.filter(bot =>
      [bot.name, bot.description, bot.type].some(value => String(value || '').toLowerCase().includes(query))
    );
    $('catalogue-count').textContent = matches.length + (matches.length === 1 ? ' bot' : ' bots');
    host.replaceChildren();
    if (!matches.length) {
      const empty = make('div', 'catalogue-empty');
      empty.append(make('strong', '', 'No bots found'), make('p', 'muted', 'Try another search term.'));
      host.append(empty);
      return;
    }
    for (const bot of matches) {
      const card = make('button', 'bot-catalogue-card');
      card.type = 'button';
      card.disabled = !!bot.maintenance;
      card.setAttribute('aria-label', bot.maintenance ? bot.name + ', under maintenance' : 'Deploy ' + bot.name);
      const top = make('div', 'catalogue-card-top');
      const artwork = make('span', 'catalogue-artwork');
      if (bot.logoData) {
        const img = document.createElement('img');
        img.src = bot.logoData;
        img.alt = '';
        img.loading = 'lazy';
        artwork.append(img);
      } else {
        artwork.append(make('span', 'catalogue-artwork-fallback', bot.type === 'raymon_v2' ? 'V2' : 'R'));
      }
      const status = make('span', 'catalogue-status ' + (bot.maintenance ? 'is-maintenance' : 'is-available'),
        bot.maintenance ? 'Under Maintenance' : 'Available');
      top.append(artwork, status);
      const name = make('h3', 'catalogue-card-name', bot.name);
      const description = make('p', 'catalogue-card-description', bot.description);
      const metrics = make('div', 'catalogue-card-metrics');
      const deployments = make('div', 'catalogue-metric');
      deployments.append(make('span', '', 'Active deployments'), make('strong', '', String(bot.activeDeployments || 0)));
      const cost = make('div', 'catalogue-metric');
      cost.append(make('span', '', 'Deploy charge'), make('strong', '', Number(bot.deploymentCost || 0).toLocaleString() + ' coins'));
      const daily = make('div', 'catalogue-metric');
      daily.append(make('span', '', 'Daily charge'), make('strong', '', Number(bot.dailyCost || 0).toLocaleString() + ' coins / 24h'));
      metrics.append(deployments, cost, daily);
      const action = make('span', 'catalogue-card-action', bot.maintenance ? 'Temporarily unavailable' : 'Deploy bot');
      card.append(top, name, description, metrics, action);
      if (!bot.maintenance) card.addEventListener('click', () => window.beginCatalogueDeployment?.(bot.type));
      host.append(card);
    }
  }
  window.renderBotCatalogue = items => {
    catalogue = Array.isArray(items) ? items : [];
    render();
  };
  $('catalogue-search')?.addEventListener('input', render);
  if (typeof current !== 'undefined' && current?.catalogue) window.renderBotCatalogue(current.catalogue);
})();