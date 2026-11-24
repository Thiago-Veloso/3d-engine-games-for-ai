// Mesh toolkit entry point. Everything an asset author needs to build geometry by code.
export { Mesh } from './mesh.js';
export { box, plane, cylinder, cone, sphere, icosphere, torus, lathe, extrude, sweep, triangulate } from './primitives.js';
export { terrain, scatter } from './terrain.js';
export { autoWeights, bindJoint, boneSegments } from './skin.js';
export { simplify, simplifyChain, measureError } from './simplify.js';
