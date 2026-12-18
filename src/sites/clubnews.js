const {siteAdapter} = require('./adapter');

module.exports = siteAdapter({
  siteId: 'clubnews', origins: ['https://clubnews.biz', 'https://www.clubnews.biz'],
  bodySelector: '#dle-content > .Dwrapper:first-child .entry-content', thanksResponseTarget: '#thx'
});
