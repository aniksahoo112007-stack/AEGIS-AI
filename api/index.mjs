import { waitUntil } from '@vercel/functions';
import { createServerlessHandler } from '../backend/dist/backend/src/serverless.js';
import { createServerlessApp } from '../backend/dist/backend/src/runtime.js';

// No listener or background worker is started at module import.
export default createServerlessHandler(createServerlessApp, waitUntil);
