const {isWorkflowId, normalizeUrls} = require('../domain/workflow-packages');
const {validQualities} = require('../domain/emby-completion');
const {isAllowedUrl, isCollectorUrl, navigationOrigins} = require('../domain/delivery-origins');
const {siteOrigins} = require('../sites/registry');

const DELIVERY_TYPES = new Set(['direct', 'lficrypt', 'controlc']);
const QUALITIES = new Set(['1080p', '2160p']);
const VIDEO_CODECS = new Set(['AVC/H.264', 'HEVC/H.265']);

class RequestError extends Error {
  constructor(detail, code = 'invalid_registration') {
    super(detail);
    this.code = code;
    this.detail = detail;
  }
}

function isObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function requiredString(value, field, maximum = 1024) {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) {
    throw new RequestError(`${field} is required`);
  }
  return value.trim();
}
function positiveInteger(value, field) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RequestError(`${field} must be a positive integer`);
  return value;
}
function nonNegativeInteger(value, field) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RequestError(`${field} must be a non-negative integer`);
  return value;
}
function publicUrl(value, field) {
  let url;
  try { url = new URL(value); } catch { throw new RequestError(`${field} must be an HTTP URL`); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new RequestError(`${field} must be an HTTP URL without credentials`);
  }
  url.hash = '';
  return url.href;
}

function normalizeVersion(value, index) {
  if (!isObject(value)) throw new RequestError(`versions[${index}] must be an object`);
  const quality = requiredString(value.quality, `versions[${index}].quality`, 16);
  if (!QUALITIES.has(quality)) throw new RequestError(`versions[${index}].quality is unsupported`);
  const videoCodec = requiredString(value.videoCodec, `versions[${index}].videoCodec`, 32);
  if (!VIDEO_CODECS.has(videoCodec)) throw new RequestError(`versions[${index}].videoCodec is unsupported`);
  const siteId = requiredString(value.siteId, `versions[${index}].siteId`, 64);
  const origins = siteOrigins.get(siteId);
  if (!origins) throw new RequestError(`versions[${index}].siteId is unsupported`);
  const articleUrl = publicUrl(value.articleUrl, `versions[${index}].articleUrl`);
  const landingUrl = publicUrl(value.landingUrl, `versions[${index}].landingUrl`);
  const path = value.deliveryPath;
  if (!isObject(path) || !DELIVERY_TYPES.has(path.type)) {
    throw new RequestError(`versions[${index}].deliveryPath is invalid`);
  }
  const deliveryPath = {type: path.type,
    entryUrl: publicUrl(path.entryUrl, `versions[${index}].deliveryPath.entryUrl`),
    lastUnlockedUrl: publicUrl(path.lastUnlockedUrl, `versions[${index}].deliveryPath.lastUnlockedUrl`)};
  if (deliveryPath.lastUnlockedUrl !== landingUrl) {
    throw new RequestError(`versions[${index}].landingUrl does not match the selected path`);
  }
  if (!isAllowedUrl(articleUrl, origins)) {
    throw new RequestError(`versions[${index}].articleUrl is outside the selected source`);
  }
  if (path.type === 'direct' && (articleUrl !== landingUrl || deliveryPath.entryUrl !== articleUrl)) {
    throw new RequestError(`versions[${index}] direct path must use the article URL`);
  }
  if (path.type !== 'direct' && !isCollectorUrl(deliveryPath.entryUrl, path.type)) {
    throw new RequestError(`versions[${index}].deliveryPath.entryUrl is outside the selected collector`);
  }
  if (!isAllowedUrl(landingUrl, navigationOrigins(path.type, origins))) {
    throw new RequestError(`versions[${index}].landingUrl is outside the selected source and collector`);
  }
  return {quality, videoCodec,
    packageName: requiredString(value.packageName, `versions[${index}].packageName`), siteId,
    sourceVariantKey: requiredString(value.sourceVariantKey, `versions[${index}].sourceVariantKey`, 512),
    articleUrl, landingUrl, deliveryPath};
}

function normalizeRegistration(body) {
  if (!isObject(body) || body.schemaVersion !== 1) throw new RequestError('schemaVersion must be 1');
  const rootWorkflowId = requiredString(body.rootWorkflowId, 'rootWorkflowId', 256);
  if (!isWorkflowId(rootWorkflowId)) throw new RequestError('rootWorkflowId is invalid');
  if (!validQualities(body.selectedQualities)
    || new Set(body.selectedQualities).size !== body.selectedQualities.length) {
    throw new RequestError('selectedQualities must contain 1080p and optionally 2160p');
  }
  if (!Array.isArray(body.versions) || body.versions.length !== body.selectedQualities.length) {
    throw new RequestError('versions must match selectedQualities');
  }
  const versions = body.versions.map(normalizeVersion);
  if (new Set(versions.map(item => item.quality)).size !== versions.length
    || !body.selectedQualities.every(quality => versions.some(item => item.quality === quality))
    || new Set(versions.map(item => item.packageName)).size !== versions.length) {
    throw new RequestError('versions must have distinct selected qualities and package names');
  }
  if (!Array.isArray(body.hosts) || !body.hosts.length) throw new RequestError('hosts is required');
  const hosts = [...new Set(body.hosts.map((host, index) => {
    const value = requiredString(host, `hosts[${index}]`, 253).toLowerCase();
    if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value)) {
      throw new RequestError(`hosts[${index}] is invalid`);
    }
    return value;
  }))];
  let rarLinks;
  try { rarLinks = normalizeUrls(body.rarLinks); }
  catch { throw new RequestError('rarLinks must contain HTTP URLs'); }
  if (rarLinks.some(value => { const url = new URL(value); return url.username || url.password; })) {
    throw new RequestError('rarLinks must not contain credentials');
  }
  const startedAt = new Date(body.startedAt);
  if (typeof body.startedAt !== 'string' || Number.isNaN(startedAt.getTime())) {
    throw new RequestError('startedAt must be an ISO timestamp');
  }
  let submittedEpisodes;
  if (body.submittedEpisodes !== undefined) {
    if (!Array.isArray(body.submittedEpisodes) || !body.submittedEpisodes.length
      || body.submittedEpisodes.some(value => !Number.isSafeInteger(value) || value < 0)) {
      throw new RequestError('submittedEpisodes must be a non-empty array of non-negative integers');
    }
    submittedEpisodes = [...new Set(body.submittedEpisodes)].sort((a, b) => a - b);
  }
  const registration = {tmdbId: positiveInteger(body.tmdbId, 'tmdbId'),
    seasonNumber: nonNegativeInteger(body.seasonNumber, 'seasonNumber'),
    title: requiredString(body.title, 'title', 500),
    ...(body.year === undefined ? {} : {year: positiveInteger(body.year, 'year')}),
    collaborator: body.collaborator == null ? null : requiredString(body.collaborator, 'collaborator', 256),
    rootWorkflowId, ...(submittedEpisodes ? {submittedEpisodes} : {}),
    selectedQualities: [...body.selectedQualities], hosts, versions};
  return {rootWorkflowId, workflowId: rootWorkflowId, tmdbId: registration.tmdbId,
    seasonNumber: registration.seasonNumber, registration, rarLinks, startedAt};
}

module.exports = {normalizeRegistration, RequestError};
