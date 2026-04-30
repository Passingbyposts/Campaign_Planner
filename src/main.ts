import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';
import { initWorld } from './lib/world';
import { initApp, initMapConfig } from './lib/config';

// Load app/world/map config from /api/config/* before mount so the first
// paint already has the correct branding, world scale, and map filename.
// Failures fall back to defaults — see config.ts.
await Promise.all([initApp(), initWorld(), initMapConfig()]);

const target = document.getElementById('app');
if (!target) throw new Error('#app missing');

mount(App, { target });
