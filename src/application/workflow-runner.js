const {preparePackages} = require('../domain/workflow-packages');

class WorkflowPhaseError extends Error {
  constructor(phase, cause) {
    super(cause?.message || String(cause));
    this.phase = phase;
    this.detail = this.message;
    this.cause = cause;
  }
}

async function inPhase(phase, operation) {
  try { return await operation(); }
  catch (error) { throw error instanceof WorkflowPhaseError ? error : new WorkflowPhaseError(phase, error); }
}

function createWorkflowRunner({taskflow}) {
  return {async runWorkflow({rootWorkflowId, groups}) {
    const submission = preparePackages(groups);
    const root = await inPhase('template', () => taskflow.getWorkflow(rootWorkflowId));
    const template = root?.creation_payload;
    if (root?.id !== rootWorkflowId || !template || typeof template !== 'object'
      || Array.isArray(template) || !Array.isArray(template.packages)) {
      throw new WorkflowPhaseError('template', new Error('TaskFlow root template is invalid'));
    }
    const packageIds = await inPhase('submission', () => taskflow.submitToJDownloader(submission.packages));
    const workflowId = await inPhase('create', () => taskflow.createWorkflow({...template, packages: packageIds}));
    if (workflowId === rootWorkflowId) {
      throw new WorkflowPhaseError('create', new Error('TaskFlow Create returned the root workflow'));
    }
    const startedAt = await inPhase('start', () => taskflow.startWorkflow(workflowId));
    if (typeof startedAt !== 'string' || Number.isNaN(Date.parse(startedAt))) {
      throw new WorkflowPhaseError('start', new Error('TaskFlow Start response is invalid'));
    }
    return {workflowId, rarLinks: submission.rarLinks, startedAt};
  }};
}

module.exports = {createWorkflowRunner, WorkflowPhaseError};
