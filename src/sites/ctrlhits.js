const {siteAdapter} = require('./adapter');

module.exports = siteAdapter({
  siteId: 'ctrlhits', origins: ['https://ctrlhits.online'],
  bodySelector: '#maincontent > .postpadding', lockSelector: '.thanksbtn[onclick]'
});
