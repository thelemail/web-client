/// <reference lib="webworker" />
import { claimsJob } from '../artifacts/claims';
import { hydrateJob, uploadJob } from '../artifacts/jobs';
import { vectorHydrateJob, vectorUploadJob } from '../artifacts/semantic';
import { embeddingsJob } from '../model/job';
import { attachmentJob, bodyJob, describeJob, sourceSyncJob } from '../sync/jobs';
import { ocrJob } from '../sync/ocr';
import { maintenanceJob, serve } from './host';

serve(self as unknown as DedicatedWorkerGlobalScope, [
	sourceSyncJob,
	describeJob,
	hydrateJob,
	claimsJob,
	bodyJob,
	attachmentJob,
	ocrJob,
	vectorHydrateJob,
	embeddingsJob,
	uploadJob,
	vectorUploadJob,
	maintenanceJob
]);
