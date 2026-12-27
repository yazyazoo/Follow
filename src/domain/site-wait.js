const DEFAULT_SITE_WAIT_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

function isSiteWaitDays(value) {
  return Number.isFinite(value) && value > 0 && Number.isFinite(new Date(Date.now() + value * DAY_MS).getTime());
}

module.exports = {DEFAULT_SITE_WAIT_DAYS, isSiteWaitDays};
