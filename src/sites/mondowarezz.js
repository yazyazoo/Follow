const {siteAdapter} = require('./adapter');

module.exports = siteAdapter({
  siteId: 'mondowarezz', origins: ['https://mondowarezz.cz'],
  bodySelector: '#dle-content article.full .locandina-short'
});
