// Dynamic AABB tree (broad phase): proxies with fat boxes, incremental insert with a surface-area cost and AVL-style
// rotations, remove, move, box queries and ray casts. Many inserts before the first query are bulk-built top-down
// (thousands of static colliders placed at load build one balanced tree instead of thousands of inserts).
const NULL = -1;

export class AABBTree {
  constructor(capacity = 64) {
    this.cap = 0; this.root = NULL; this.free = NULL; this.count = 0;
    this.pending = new Set(); // proxies waiting for the next flush (bulk build)
    this.stack = new Int32Array(256);
    this.grow(capacity);
  }
  grow(n) {
    const old = this;
    const box = new Float64Array(n * 6), parent = new Int32Array(n), c1 = new Int32Array(n), c2 = new Int32Array(n), height = new Int32Array(n), data = new Array(n);
    if (this.cap) { box.set(old.box); parent.set(old.parent); c1.set(old.c1); c2.set(old.c2); height.set(old.height); for (let i = 0; i < this.cap; i++) data[i] = old.data[i]; }
    for (let i = this.cap; i < n; i++) { parent[i] = i + 1 < n ? i + 1 : this.free; height[i] = -1; c1[i] = c2[i] = NULL; }
    const first = this.cap;
    Object.assign(this, { box, parent, c1, c2, height, data });
    // link the new nodes into the free list
    if (n > first) { parent[n - 1] = this.free; this.free = first; }
    this.cap = n;
  }
  alloc() {
    if (this.free === NULL) this.grow(this.cap * 2);
    const id = this.free; this.free = this.parent[id];
    this.parent[id] = NULL; this.c1[id] = this.c2[id] = NULL; this.height[id] = 0; this.data[id] = null;
    return id;
  }
  release(id) { this.parent[id] = this.free; this.height[id] = -1; this.data[id] = null; this.free = id; }

  /** Adds a proxy with box [minx, miny, minz, maxx, maxy, maxz]. Returns its id. */
  create(aabb, data) {
    const id = this.alloc();
    this.box.set(aabb, id * 6); this.data[id] = data; this.count++;
    this.pending.add(id);
    return id;
  }
  destroy(id) {
    if (!this.pending.delete(id)) this.removeLeaf(id);
    this.release(id); this.count--;
  }
  /** Changes a proxy's box. */
  move(id, aabb) {
    if (this.pending.has(id)) { this.box.set(aabb, id * 6); return; }
    this.removeLeaf(id); this.box.set(aabb, id * 6); this.insertLeaf(id);
  }
  /** Inserts pending proxies: one by one when few, otherwise rebuilds the whole tree top-down. */
  flush() {
    if (!this.pending.size) return;
    const p = [...this.pending];
    this.pending.clear();
    if (p.length < 64) { for (const id of p) this.insertLeaf(id); return; }
    const leaves = p.slice();
    this.collectLeaves(this.root, leaves);
    // free the internal nodes of the old tree
    this.freeInternal(this.root);
    this.root = this.buildTopDown(leaves, 0, leaves.length);
    this.parent[this.root] = NULL;
  }
  collectLeaves(n, out) {
    if (n === NULL) return;
    if (this.c1[n] === NULL) { out.push(n); return; }
    this.collectLeaves(this.c1[n], out); this.collectLeaves(this.c2[n], out);
  }
  freeInternal(n) {
    if (n === NULL || this.c1[n] === NULL) return;
    this.freeInternal(this.c1[n]); this.freeInternal(this.c2[n]); this.release(n);
  }
  buildTopDown(ids, a, b) {
    if (b - a === 1) { const id = ids[a]; this.c1[id] = this.c2[id] = NULL; this.height[id] = 0; return id; }
    const B = this.box;
    let lo0 = Infinity, lo1 = Infinity, lo2 = Infinity, hi0 = -Infinity, hi1 = -Infinity, hi2 = -Infinity;
    for (let i = a; i < b; i++) {
      const o = ids[i] * 6, x = B[o] + B[o + 3], y = B[o + 1] + B[o + 4], z = B[o + 2] + B[o + 5];
      if (x < lo0) lo0 = x; if (x > hi0) hi0 = x; if (y < lo1) lo1 = y; if (y > hi1) hi1 = y; if (z < lo2) lo2 = z; if (z > hi2) hi2 = z;
    }
    const ax = hi0 - lo0 >= hi1 - lo1 && hi0 - lo0 >= hi2 - lo2 ? 0 : hi1 - lo1 >= hi2 - lo2 ? 1 : 2;
    const sub = ids.slice(a, b).sort((p, q) => (B[p * 6 + ax] + B[p * 6 + ax + 3]) - (B[q * 6 + ax] + B[q * 6 + ax + 3]));
    for (let i = a; i < b; i++) ids[i] = sub[i - a];
    const m = (a + b) >> 1;
    const l = this.buildTopDown(ids, a, m), r = this.buildTopDown(ids, m, b);
    const n = this.alloc();
    this.c1[n] = l; this.c2[n] = r; this.parent[l] = n; this.parent[r] = n;
    this.height[n] = 1 + Math.max(this.height[l], this.height[r]);
    this.union(n, l, r);
    return n;
  }
  union(n, a, b) {
    const B = this.box, o = n * 6, p = a * 6, q = b * 6;
    for (let k = 0; k < 3; k++) { B[o + k] = Math.min(B[p + k], B[q + k]); B[o + 3 + k] = Math.max(B[p + 3 + k], B[q + 3 + k]); }
  }
  area(o) { const B = this.box, x = B[o + 3] - B[o], y = B[o + 4] - B[o + 1], z = B[o + 5] - B[o + 2]; return 2 * (x * y + y * z + z * x); }
  areaUnion(p, q) {
    const B = this.box;
    const x = Math.max(B[p + 3], B[q + 3]) - Math.min(B[p], B[q]), y = Math.max(B[p + 4], B[q + 4]) - Math.min(B[p + 1], B[q + 1]), z = Math.max(B[p + 5], B[q + 5]) - Math.min(B[p + 2], B[q + 2]);
    return 2 * (x * y + y * z + z * x);
  }

  insertLeaf(leaf) {
    if (this.root === NULL) { this.root = leaf; this.parent[leaf] = NULL; return; }
    const lo = leaf * 6;
    let index = this.root;
    while (this.c1[index] !== NULL) {
      const c1 = this.c1[index], c2 = this.c2[index];
      const area = this.area(index * 6), combined = this.areaUnion(index * 6, lo);
      const cost = 2 * combined, inherit = 2 * (combined - area);
      const costOf = (c) => {
        const u = this.areaUnion(c * 6, lo);
        return this.c1[c] === NULL ? u + inherit : u - this.area(c * 6) + inherit;
      };
      const cost1 = costOf(c1), cost2 = costOf(c2);
      if (cost < cost1 && cost < cost2) break;
      index = cost1 < cost2 ? c1 : c2;
    }
    const sibling = index, oldParent = this.parent[sibling], np = this.alloc();
    this.parent[np] = oldParent; this.union(np, leaf, sibling); this.height[np] = this.height[sibling] + 1;
    if (oldParent !== NULL) { if (this.c1[oldParent] === sibling) this.c1[oldParent] = np; else this.c2[oldParent] = np; }
    else this.root = np;
    this.c1[np] = sibling; this.c2[np] = leaf; this.parent[sibling] = np; this.parent[leaf] = np;
    this.fixUp(this.parent[leaf]);
  }
  removeLeaf(leaf) {
    if (leaf === this.root) { this.root = NULL; return; }
    const parent = this.parent[leaf], grand = this.parent[parent], sibling = this.c1[parent] === leaf ? this.c2[parent] : this.c1[parent];
    if (grand !== NULL) {
      if (this.c1[grand] === parent) this.c1[grand] = sibling; else this.c2[grand] = sibling;
      this.parent[sibling] = grand; this.release(parent);
      this.fixUp(grand);
    } else { this.root = sibling; this.parent[sibling] = NULL; this.release(parent); }
  }
  fixUp(index) {
    while (index !== NULL) {
      index = this.balance(index);
      const a = this.c1[index], b = this.c2[index];
      this.height[index] = 1 + Math.max(this.height[a], this.height[b]);
      this.union(index, a, b);
      index = this.parent[index];
    }
  }
  /** AVL rotation when one side is two levels deeper. Returns the new subtree root. */
  balance(A) {
    const { c1, c2, height, parent } = this;
    if (c1[A] === NULL || height[A] < 2) return A;
    const B = c1[A], C = c2[A], bal = height[C] - height[B];
    const rotate = (up, down) => { // `up` (a child of A) becomes the parent of A; `down` is A's other child
      const F = c1[up], G = c2[up];
      c1[up] = A; parent[up] = parent[A]; parent[A] = up;
      const pa = parent[up];
      if (pa !== NULL) { if (c1[pa] === A) c1[pa] = up; else c2[pa] = up; } else this.root = up;
      const keepF = height[F] > height[G];
      const stay = keepF ? F : G, move = keepF ? G : F;
      c2[up] = stay;
      if (c1[A] === up) c1[A] = move; else c2[A] = move;
      parent[move] = A;
      this.union(A, c1[A], c2[A]); this.union(up, c1[up], c2[up]);
      height[A] = 1 + Math.max(height[c1[A]], height[c2[A]]);
      height[up] = 1 + Math.max(height[c1[up]], height[c2[up]]);
      return up;
    };
    if (bal > 1) return rotate(C, B);
    if (bal < -1) return rotate(B, C);
    return A;
  }

  /** Calls fn(data, id) for every proxy whose box overlaps [minx..maxz]; fn returning false stops. */
  query(a, fn) {
    this.flush();
    if (this.root === NULL) return;
    const B = this.box;
    let st = this.stack, sp = 0; st[sp++] = this.root;
    while (sp) {
      const n = st[--sp], o = n * 6;
      if (B[o] > a[3] || B[o + 3] < a[0] || B[o + 1] > a[4] || B[o + 4] < a[1] || B[o + 2] > a[5] || B[o + 5] < a[2]) continue;
      if (this.c1[n] === NULL) { if (fn(this.data[n], n) === false) return; continue; }
      if (sp + 2 >= st.length) { const s2 = new Int32Array(st.length * 2); s2.set(st); st = this.stack = s2; }
      st[sp++] = this.c1[n]; st[sp++] = this.c2[n];
    }
  }
  /** Ray o + d t, t in [0, maxT]. fn(data, maxT) returns the new maxT (a hit shortens the ray; < 0 stops). */
  raycast(o, d, maxT, fn, pad = 0) {
    this.flush();
    if (this.root === NULL) return;
    const B = this.box;
    let st = this.stack, sp = 0; st[sp++] = this.root;
    outer: while (sp) {
      const n = st[--sp], k = n * 6;
      let t0 = 0, t1 = maxT;
      for (let ax = 0; ax < 3; ax++) {
        const lo = B[k + ax] - pad, hi = B[k + 3 + ax] + pad;
        if (d[ax] === 0) { if (o[ax] < lo || o[ax] > hi) continue outer; continue; }
        let a = (lo - o[ax]) / d[ax], b = (hi - o[ax]) / d[ax];
        if (a > b) { const t = a; a = b; b = t; }
        if (a > t0) t0 = a; if (b < t1) t1 = b;
        if (t0 > t1) continue outer;
      }
      if (this.c1[n] === NULL) { const r = fn(this.data[n], maxT); if (r < 0) return; maxT = r; continue; }
      if (sp + 2 >= st.length) { const s2 = new Int32Array(st.length * 2); s2.set(st); st = this.stack = s2; }
      st[sp++] = this.c1[n]; st[sp++] = this.c2[n];
    }
  }
  /** Height of the tree (for tests and stats). */
  depth() { this.flush(); return this.root === NULL ? 0 : this.height[this.root]; }
}
