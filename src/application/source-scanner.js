const {normalizeUrls, preparePackages} = require('../domain/workflow-packages');

function operationError(phase, detail, context) {
  return Object.assign(new Error(detail), {phase, detail, ...(context ? {context} : {})});
}

function selectedVersions(root) {
  const qualities = root?.registration?.selectedQualities;
  const versions = root?.registration?.versions;
  if (!Array.isArray(qualities) || !qualities.length || !Array.isArray(versions)) {
    throw operationError('registration', 'Follow registration selections are invalid');
  }
  return qualities.map(quality => {
    const matches = versions.filter(version => version?.quality === quality);
    const version = matches[0];
    if (matches.length !== 1 || typeof version.packageName !== 'string' || !version.packageName.trim()
      || typeof version.siteId !== 'string' || !version.siteId
      || typeof version.articleUrl !== 'string' || !version.articleUrl) {
      throw operationError('registration', 'Follow registration version is invalid');
    }
    return version;
  });
}

function createSourceScanner({repository, reader, logger}) {
  return {async scanSources(root) {
    const consumed = new Set(await repository.listConsumedLinks(root.rootWorkflowId));
    const allowedHosts = new Set(root.registration?.hosts || []);
    const groups = [];
    for (const version of selectedVersions(root)) {
      const result = await reader.readLanding(version);
      if (!Array.isArray(result?.links)) {
        throw operationError('landing', result?.detail || result?.code || 'landing_unavailable', {
          siteId: version.siteId, articleUrl: version.articleUrl,
          landingUrl: version.deliveryPath?.lastUnlockedUrl || version.landingUrl,
          attempts: result?.attempts,
          ...(result?.diagnostic ? {diagnostic: result.diagnostic} : {})
        });
      }
      if (result.landingChanged && result.landingUrl) {
        await repository.updateLanding(root.rootWorkflowId, {sourceVariantKey: version.sourceVariantKey,
          quality: version.quality, type: version.deliveryPath?.type, url: result.landingUrl});
        logger.warn('follow_landing_updated', {rootWorkflowId: root.rootWorkflowId,
          siteId: version.siteId, quality: version.quality});
      }
      let observed;
      try { observed = normalizeUrls(result.links); }
      catch (error) { throw operationError('landing', error.code || error.message); }
      const links = observed.filter(link => {
        const host = new URL(link).hostname;
        return (allowedHosts.size === 0 || allowedHosts.has(host)) && !consumed.has(link);
      });
      logger.info('follow_source_scanned', {rootWorkflowId: root.rootWorkflowId,
        siteId: version.siteId, quality: version.quality, newArchives: links.length});
      groups.push({name: version.packageName.trim(), quality: version.quality, links});
    }
    if (groups.some(group => group.links.length === 0)) return null;
    try { return preparePackages(groups).groups; }
    catch (error) { throw operationError('landing', error.code || error.message); }
  }};
}

module.exports = {createSourceScanner};
