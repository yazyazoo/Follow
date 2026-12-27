const {siteAdapter} = require('./adapter');

module.exports = siteAdapter({
  siteId: 'oltreilparadiso',
  origins: ['https://oltreilparadiso.link', 'https://oltreilparadiso.fans', 'https://oltreilparadiso.foo'],
  bodySelector: 'article.page .page__text', lockSelector: null, thanksEndpoint: null
});
