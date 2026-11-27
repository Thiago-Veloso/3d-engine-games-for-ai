const view = window.__minaView || 'game';
const walk = await import('/games/mina/play/walk.js');
if (view === 'close') Object.assign(walk.FOLLOW, { offset: [2.6, 1.6, 3.0], lookHeight: 0.85, deadZone: 0, settle: 6, heightSettle: 6, fov: 40, bounds: { x: [-99, 99], z: [-99, 99] } });
if (view === 'close') scene.camera({ fov: 40 });
const wait = async (f) => { for (let i = 0; i < 1200 && !f(); i++) await new Promise((r) => setTimeout(r, 100)); };
await wait(() => window.engine.skeletons?.().length && scene.skeleton(window.engine.skeletons()[0].id ?? window.engine.skeletons()[0].entity).motion?.walker?.ready);
