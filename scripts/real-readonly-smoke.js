const {loadConfig} = require('../src/config');
const {TaskflowClient} = require('../src/integrations/taskflow');
const {EmbyClient} = require('../src/integrations/emby');
const {TmdbClient} = require('../src/integrations/tmdb');
const {JustWatchClient} = require('../src/integrations/justwatch');
const {TelegramClient} = require('../src/integrations/telegram');

function argumentsFrom(values) {
  const result = {};
  for (let index = 0; index < values.length; index += 2) {
    const name = values[index];
    if (!/^--(?:workflow|tmdb|season|title)$/.test(name) || values[index + 1] === undefined) {
      throw new Error('usage: --workflow ID --tmdb ID --season N --title TITLE');
    }
    result[name.slice(2)] = values[index + 1];
  }
  if (!result.workflow || !/^\d+$/.test(result.tmdb || '') || !/^\d+$/.test(result.season || '')
    || !result.title) throw new Error('usage: --workflow ID --tmdb ID --season N --title TITLE');
  return {workflowId: result.workflow, tmdbId: Number(result.tmdb),
    seasonNumber: Number(result.season), title: result.title};
}

async function main() {
  const input = argumentsFrom(process.argv.slice(2));
  const config = loadConfig();
  const taskflow = new TaskflowClient({baseUrl: config.taskflow.baseUrl,
    token: config.taskflow.adminToken, timeoutMs: config.taskflow.timeoutMs});
  const emby = new EmbyClient({baseUrl: config.emby.baseUrl,
    token: config.emby.apiToken, timeoutMs: config.emby.timeoutMs});
  const tmdb = new TmdbClient({baseUrl: config.tmdb.baseUrl,
    token: config.tmdb.apiToken, timeoutMs: config.tmdb.timeoutMs});
  const justwatch = new JustWatchClient(config.justwatch);
  const telegram = new TelegramClient(config.telegram);
  const results = {};
  if (!await taskflow.getWorkflow(input.workflowId)) throw new Error('taskflow_workflow_not_found');
  results.taskflow = true;
  results.tmdbEpisodes = await tmdb.getSeasonEpisodeCount(input);
  results.embyItems = (await emby.getSeasonItems({...input, qualities: ['1080p']})).length;
  results.justwatchEpisodes = (await justwatch.getEpisodeSchedule(input)).length;
  results.telegram = await telegram.check();
  console.log(JSON.stringify(results));
}

main().catch(error => {
  console.error(JSON.stringify({error: error.message}));
  process.exitCode = 1;
});
