const sites = [
  require('./titanhd'), require('./laforestaincantata'), require('./ddlitalia'),
  require('./oltreilparadiso'), require('./clubnews'), require('./ctrlhits'),
  require('./mondowarezz'), require('./lostplanet'), require('./hditaliabits')
];
const adapters = new Map(sites.map(site => [site.siteId, site]));
const siteOrigins = new Map(sites.map(site => [site.siteId, new Set(site.origins)]));

module.exports = {adapters, siteOrigins};
