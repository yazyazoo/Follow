const {siteAdapter} = require('./adapter');

module.exports = siteAdapter({
  siteId: 'ddlitalia', origins: ['https://www.ddlitalia.biz'],
  bodySelector: '#full-story', thanksEndpoint: '/engine/ajax/thankspro.php'
});
