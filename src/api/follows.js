const express = require('express');
const {createHash, timingSafeEqual} = require('node:crypto');
const {isWorkflowId} = require('../domain/workflow-packages');
const {formatFollowActivated} = require('../application/notifications');
const {normalizeRegistration, RequestError} = require('./registration');

function sameSecret(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string' || !actual || !expected) return false;
  return timingSafeEqual(createHash('sha256').update(actual).digest(),
    createHash('sha256').update(expected).digest());
}
function bearer(value) { return /^Bearer\s+(.+)$/.exec(value || '')?.[1] || null; }
function state(root) { return {rootWorkflowId: root.rootWorkflowId,
  followEnabled: root.followEnabled === true, status: root.status, lastError: root.lastError ?? null}; }
function route(handler) { return (req, res, next) => Promise.resolve(handler(req, res)).catch(next); }
function id(value) {
  if (!isWorkflowId(value)) throw new RequestError('Follow root was not found', 'follow_not_found');
  return value;
}

function createFollowsRouter({apiToken, repository, orchestrator, notify = async () => {}}) {
  const router = express.Router();
  router.use((req, res, next) => {
    if (!sameSecret(bearer(req.get('authorization')), apiToken)) {
      res.set('WWW-Authenticate', 'Bearer');
      return res.status(401).json({error: 'unauthorized'});
    }
    next();
  });
  router.use(express.json({limit: '256kb'}));
  router.post('/follows', route(async (req, res) => {
    const result = await repository.register(normalizeRegistration(req.body));
    res.status(result.created ? 201 : 200).json({...state(result.root), created: result.created});
    if (result.created) Promise.resolve(notify(formatFollowActivated({root: result.root}))).catch(() => {});
  }));
  router.get('/follows', route(async (req, res) => res.json((await repository.listRoots()).map(state))));
  router.get('/follows/:rootWorkflowId', route(async (req, res) => {
    const root = await repository.getRoot(id(req.params.rootWorkflowId));
    if (!root) throw new RequestError('Follow root was not found', 'follow_not_found');
    res.json(state(root));
  }));
  router.patch('/follows/:rootWorkflowId', route(async (req, res) => {
    if (!req.body || Array.isArray(req.body) || Object.keys(req.body).length !== 1
      || typeof req.body.follow_enabled !== 'boolean') {
      throw new RequestError('PATCH accepts only follow_enabled', 'invalid_request');
    }
    const rootWorkflowId = id(req.params.rootWorkflowId);
    if (orchestrator.isBusy?.(rootWorkflowId)) return res.status(409).json({error: 'follow_busy'});
    const root = await repository.setEnabled(rootWorkflowId, req.body.follow_enabled);
    if (!root) throw new RequestError('Follow root was not found', 'follow_not_found');
    res.json(state(root));
  }));
  router.delete('/follows/:rootWorkflowId', route(async (req, res) => {
    const rootWorkflowId = id(req.params.rootWorkflowId);
    if (orchestrator.isBusy?.(rootWorkflowId)) return res.status(409).json({error: 'follow_busy'});
    if (!await repository.purge(rootWorkflowId)) {
      throw new RequestError('Follow root was not found', 'follow_not_found');
    }
    res.status(204).end();
  }));
  const actions = {checkSites: 'checkSites', checkEmby: 'checkEmby', updateCalendar: 'updateCalendar'};
  for (const [path, method] of Object.entries(actions)) router.post(`/follows/:rootWorkflowId/${path
    .replace(/[A-Z]/g, letter => '-' + letter.toLowerCase())}`, route(async (req, res) => {
      const result = await orchestrator[method](id(req.params.rootWorkflowId));
      if (result === 'busy') return res.status(409).json({error: 'follow_busy'});
      res.json({rootWorkflowId: req.params.rootWorkflowId, result});
    }));
  router.post('/follows/:rootWorkflowId/resume', route(async (req, res) => {
    if (!['active', 'waiting_emby'].includes(req.body?.state)) {
      throw new RequestError('resume state must be active or waiting_emby', 'invalid_request');
    }
    const result = await orchestrator.resume(id(req.params.rootWorkflowId), req.body.state);
    if (result === 'busy') return res.status(409).json({error: 'follow_busy'});
    res.json({rootWorkflowId: req.params.rootWorkflowId, result});
  }));
  router.use((error, req, res, next) => {
    if (error?.type === 'entity.too.large') return res.status(413).json({error: 'payload_too_large'});
    if (error instanceof SyntaxError && error.status === 400) return res.status(400).json({error: 'invalid_request'});
    if (error instanceof RequestError) return res.status(error.code === 'follow_not_found' ? 404 : 400)
      .json({error: error.code, detail: error.detail});
    if (error?.code === 'registration_conflict') return res.status(409).json({error: 'registration_conflict'});
    next(error);
  });
  return router;
}

module.exports = {createFollowsRouter, sameSecret};
