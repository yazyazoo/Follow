const {siteAdapter} = require('./adapter');

module.exports = siteAdapter({
  siteId: 'lostplanet', origins: ['https://lostplanet.online'],
  bodySelector: '#dle-content article.story.full .story_c'
});
