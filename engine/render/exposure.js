export const exposure = {
  exposureFrame(env) {
    const P = Math.min(1e12, Math.max(1e-12, env.exposure ?? 1.2));
    this.preExposure = P; this.displayExposure = P;
    return P;
  },
};
