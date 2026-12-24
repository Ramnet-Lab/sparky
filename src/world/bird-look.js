/** The one lit material of a kind of bird: posed, jointed and placed on the GPU from eight vec4 a bird, feathers drawn over the vertex color. */
import * as THREE from 'three/webgpu';
import { Fn, abs, attribute, cameraPosition, cameraViewMatrix, clamp, cos, cross, dot, float, floor, fract, fwidth, instanceIndex, max, mix, normalLocal, normalize, positionViewDirection, positionWorld, sign, sin, smoothstep, sqrt, step, varying, vec2, vec3 } from 'three/tsl';
import { gustAt, ripple, share, worldXZ } from './space.js';
import { KINDS } from './bird-shape.js';

export const SLOTS = 8;

const turn = (q, v) => v.add(cross(q.xyz, cross(q.xyz, v).add(v.mul(q.w))).mul(2));
const rx = (v, a) => vec3(v.x, v.y.mul(cos(a)).sub(v.z.mul(sin(a))), v.y.mul(sin(a)).add(v.z.mul(cos(a)))); // + tips the nose down
const ry = (v, a) => vec3(v.x.mul(cos(a)).add(v.z.mul(sin(a))), v.y, v.z.mul(cos(a)).sub(v.x.mul(sin(a))));
const rz = (v, a) => vec3(v.x.mul(cos(a)).sub(v.y.mul(sin(a))), v.x.mul(sin(a)).add(v.y.mul(cos(a))), v.z);

export function makeLook(name, data) {
  const K = KINDS[name], crow = name === 'crow', hawk = name === 'hawk';
  const m = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.55, metalness: 0, side: THREE.DoubleSide });
  const mine = (k) => data.element(instanceIndex.mul(SLOTS).add(k));
  const part = attribute('part', 'vec4'), plume = attribute('plume', 'vec4');
  const is = (k) => step(k - 0.5, part.x).mul(step(part.x, k + 0.5));

  m.positionNode = Fn(() => {
    const where = mine(0).toVar(), q = mine(1).toVar(), W = mine(2).toVar(), B = mine(3).toVar();
    const L = mine(4).toVar(), R = mine(5).toVar(), G = mine(6).toVar(), E = mine(7).toVar();
    const p = attribute('position', 'vec3').toVar(), n = attribute('normal', 'vec3').toVar();
    const side = part.w;

    // wing, worked in left-wing space and mirrored back
    const wing = is(2);
    const phase = W.x, amp = W.y, fold = smoothstep(0, 1, W.z);
    const shoulder = vec3(...K.shoulder), wrist = vec3(K.shoulder[0] + K.arm, K.shoulder[1], K.shoulder[2]);
    const flip = vec3(side, 1, 1);
    const w = p.mul(flip).toVar(), wn = n.mul(flip).toVar();
    const h = smoothstep(wrist.x.sub(0.05 * K.s), wrist.x.add(0.05 * K.s), w.x);
    const up = max(cos(phase), 0).mul(amp); // on the way up the hand draws back and in
    const back = W.w.add(up.mul(0.55)).mul(h);
    w.assign(ry(w.sub(wrist), back).add(wrist));
    wn.assign(ry(wn, back));
    const bend = sin(phase.sub(1.15)).mul(amp).mul(0.55).mul(h).add(h.mul(0.03));
    w.assign(rz(w.sub(wrist), bend).add(wrist));
    wn.assign(rz(wn, bend));
    const reach = clamp(w.x.sub(shoulder.x).div(K.span / 2), 0, 1);
    const twist = cos(phase).mul(amp).mul(reach).mul(-0.32);
    w.assign(rx(w.sub(shoulder), twist));
    wn.assign(rx(wn, twist));
    const lift = sin(phase).mul(amp).add(amp.mul(0.12)).add(0.06);
    w.assign(rz(w, lift).add(shoulder));
    wn.assign(rz(wn, lift));
    const shutP = attribute('shut', 'vec3'), shutN = attribute('shutN', 'vec3');
    const posed = w.mul(flip).toVar();
    // the wing closes round the outside of the body, not through it
    posed.assign(mix(posed, shutP, fold).add(vec3(side.mul(0.035 * K.s), 0.025 * K.s, 0).mul(sin(fold.mul(Math.PI)))));
    p.assign(mix(p, posed, wing));
    n.assign(mix(n, normalize(mix(wn.mul(flip), shutN, fold)), wing));

    // tail fan
    const tail = is(3), base = vec3(...K.tailBase);
    const fan = part.w.mul(B.x.mul(0.62).add(0.035)), dip = B.x.mul(-0.22);
    p.assign(mix(p, rx(ry(p.sub(base), fan.negate()), dip).add(base), tail));
    n.assign(mix(n, rx(ry(n, fan.negate()), dip), tail));

    // lower bill, then the whole head on its neck
    const jaw = vec3(...K.jaw), gape = B.w.mul(0.42).mul(is(1));
    p.assign(rx(p.sub(jaw), gape).add(jaw));
    const headed = step(part.x, 1.5).add(is(7)), hw = part.y.mul(headed);
    const neck = vec3(...K.neck), nod = B.z.mul(hw), look = B.y.mul(hw);
    const hp = ry(rx(p.sub(neck), nod), look).add(neck).add(vec3(0, G.y, G.x).mul(hw));
    p.assign(mix(p, hp, headed));
    n.assign(mix(n, ry(rx(n, nod), look), headed));

    // legs: the foot is given, the joint between bends backward
    const thigh = is(4), shank = is(5), toe = is(6), leg = thigh.add(shank);
    const foot = mix(R.xyz, L.xyz, step(0, side));
    const hip = vec3(side.mul(K.hip[0]), K.hip[1], K.hip[2]);
    const d = foot.sub(hip), far = clamp(d.length(), Math.abs(K.thigh - K.shank) + 0.002, K.thigh + K.shank - 0.0005);
    const dir = normalize(d);
    const x = far.mul(far).add(K.thigh ** 2 - K.shank ** 2).div(far.mul(2));
    const out = sqrt(max(float(K.thigh ** 2).sub(x.mul(x)), 0));
    const behind = normalize(vec3(0, 0, -1).add(dir.mul(dir.z)));
    const knee = hip.add(dir.mul(x)).add(behind.mul(out));
    const from = mix(hip, knee, shank), to = mix(knee, foot, shank);
    const axis = normalize(to.sub(from)), e1 = normalize(vec3(1, 0, 0).sub(axis.mul(axis.x))), e2 = cross(axis, e1);
    const ring = attribute('position', 'vec3'), rn = attribute('normal', 'vec3');
    p.assign(mix(p, mix(from, to, part.y).add(e1.mul(ring.x)).add(e2.mul(ring.y)), leg));
    n.assign(mix(n, normalize(e1.mul(rn.x).add(e2.mul(rn.y))), leg));

    const world = turn(q, p.mul(where.w)).add(where.xyz).toVar();
    const nw = turn(q, n).toVar();
    // toes lie flat on whatever he stands on: ground slope, or wrapped over a branch; in the air they hang and curl
    const ty = ring.y.add(G.z.mul(ring.x).add(G.w.mul(ring.z)).mul(step(E.z, 0)));
    const toeOut = sqrt(ring.x.mul(ring.x).add(ring.z.mul(ring.z)));
    const flat = vec3(ring.x, ty.sub(max(toeOut.sub(K.toe * 0.22), 0).mul(E.y)), ring.z);
    const limp = turn(q, vec3(ring.x.mul(0.5), ring.y.sub(toeOut.mul(0.75)), ring.z.mul(0.4)));
    const toed = turn(q, foot.mul(where.w)).add(where.xyz).add(mix(ry(flat, R.w), limp, E.x).mul(where.w));
    world.assign(mix(world, toed, toe));
    nw.assign(mix(nw, ry(rn, R.w), toe));

    // on a twig he rides the same wind the tree bends to
    const sway = E.z, gust = gustAt(worldXZ(where.xyz)), t = share.time;
    const lean = gust.mul(sway.mul(sway)).mul(0.14).mul(sin(t.mul(1.15).add(G.z)).mul(0.4).add(0.75));
    world.addAssign(vec3(share.wind.x, 0, share.wind.y).mul(lean)
      .add(vec3(0, sin(t.mul(2.1).add(G.z.mul(3))).mul(sway).mul(gust).mul(0.035), 0)).mul(step(0.001, sway)));

    normalLocal.assign(normalize(nw));
    return world;
  })();

  // feathers are thin sheets that fold into new places: the lit side is whichever one faces the eye, however they were wound
  const facet = varying(normalLocal), seen = normalize(varying(cameraViewMatrix.transformDirection(normalLocal)));
  m.normalNode = seen.mul(sign(dot(seen, positionViewDirection).add(0.12)));

  const tint = varying(attribute('tint', 'vec3')), uv = varying(plume), kind = varying(part), tone = varying(mine(4).w), rest = varying(attribute('position', 'vec3'));
  const feathers = Fn(() => {
    const c = tint.toVar();
    // body: overlapping rows of small feathers, each with a dark root and a lighter rounded edge
    const body = step(uv.z, 0.5);
    const rows = uv.y.mul(crow ? 74 : 62).add(ripple(vec2(uv.x.mul(34), uv.y.mul(20))).mul(0.45)), cols = uv.x.mul(crow ? 22 : 18).add(floor(rows).mul(0.5));
    const cell = fract(cols).sub(0.5), edge = fract(rows.add(cell.mul(cell).mul(1.6)));
    const fine = clamp(float(1.5).sub(fwidth(rows).mul(2.5)), 0, 1);
    const scale = smoothstep(0.05, 0.8, edge).mul(1.0).add(0.5).add(float(1).sub(smoothstep(0, 0.14, abs(cell))).mul(0.18));
    const mottle = ripple(vec2(uv.x.mul(19), uv.y.mul(38))).mul(0.16).add(1);
    // flight feathers: a pale shaft, barbs slanting off it, soft dark margins
    const card = step(0.5, uv.z).mul(step(uv.z, 1.5));
    const barb = sin(uv.y.mul(150).sub(abs(uv.x).mul(16)).add(uv.x.mul(3)));
    const calm = clamp(float(1.6).sub(fwidth(uv.y).mul(38)), 0, 1);
    const vane = barb.mul(0.14).mul(calm).add(1).mul(mix(1, 0.55, smoothstep(0.62, 1, abs(uv.x)))).mul(mix(1.05, 0.75, uv.y));
    const shaft = float(1).sub(smoothstep(0.03, 0.14, abs(uv.x))).mul(float(1).sub(uv.y.mul(0.6)));
    c.mulAssign(mix(1, mix(1, scale, fine).mul(mottle), body));
    c.mulAssign(mix(1, vane, card));
    c.addAssign(tint.mul(0.9).add(0.006).mul(shaft).mul(card).mul(calm));
    // the coverts: scalloped rows across the wing
    const covert = step(3.5, uv.z), sr = uv.y.mul(5.2), sc = fract(uv.x.mul(7).add(floor(sr).mul(0.5))).sub(0.5), se = fract(sr.add(sc.mul(sc).mul(1.8)));
    c.mulAssign(mix(1, smoothstep(0.03, 0.55, se).mul(0.75).add(0.55), covert.mul(clamp(float(1.4).sub(fwidth(sr).mul(2)), 0, 1))));
    if (name === 'song') { // half the flock are hens: brown, streaked, buff below
      const streak = smoothstep(0.0, 0.5, ripple(vec2(rest.x.mul(520), rest.z.mul(95))));
      const belly = smoothstep(0.012, -0.012, rest.y).mul(step(kind.x, 0.5));
      const hen = mix(mix(vec3(0.028, 0.018, 0.010), vec3(0.17, 0.12, 0.065), streak), mix(vec3(0.06, 0.04, 0.022), vec3(0.42, 0.34, 0.22), streak), belly);
      const bare = step(1.5, uv.z).mul(step(uv.z, 3.5));
      c.assign(mix(c, hen.mul(mix(1, vane, card)).mul(mix(1, scale, body.mul(fine))), tone.mul(float(1).sub(bare))));
    }
    if (hawk) {
      // streaks over the belly band, bars through the flight feathers, a pale underwing with its dark leading patch
      const streak = smoothstep(0.1, 0.55, ripple(vec2(rest.x.mul(150), rest.z.mul(34)))).mul(body);
      c.mulAssign(mix(1, 0.42, streak.mul(step(rest.y, 0.0)).mul(step(rest.z, 0.06))));
      const under = float(1).sub(step(0, dot(facet, cameraPosition.sub(positionWorld)))).mul(step(1.5, kind.x)).mul(step(kind.x, 2.5));
      const bars = step(0.62, fract(uv.y.mul(7))).mul(card);
      const patch = step(0.5, float(1).sub(kind.y.mul(3))).mul(float(1).sub(card));
      const pale = mix(vec3(0.46, 0.34, 0.20), vec3(0.06, 0.03, 0.015), max(max(bars.mul(0.7), patch), smoothstep(0.84, 0.95, kind.z)));
      c.assign(mix(c.mul(mix(1, 0.6, bars)), pale, under));
    }
    // the eye's catch light
    const glint = step(uv.z, 3.5).mul(step(2.5, uv.z));
    c.addAssign(vec3(0.55).mul(float(1).sub(smoothstep(0.12, 0.26, uv.xy.sub(vec2(0.28, 0.34)).length()))).mul(glint));
    if (crow) { // the blue and violet gloss that comes and goes as he turns
      const facing = abs(dot(normalize(facet), normalize(cameraPosition.sub(positionWorld))));
      const hue = mix(vec3(0.001, 0.0022, 0.0095), vec3(0.004, 0.0012, 0.0085), sin(facing.mul(5).add(rest.z.mul(14))).mul(0.5).add(0.5));
      c.addAssign(hue.mul(float(1).sub(facing).mul(0.9).add(0.2)).mul(uv.w).mul(step(uv.z, 1.5).add(covert)).mul(mix(1, scale, body.mul(fine))));
    }
    return c;
  });
  m.colorNode = feathers();
  // gloss: eye wet, bill horny, back feathers sleek, belly soft
  const sleek = step(2.5, plume.z).mul(step(plume.z, 3.5));
  m.roughnessNode = varying(mix(mix(mix(0.72, crow ? 0.46 : 0.6, plume.w), 0.34, step(1.5, plume.z).mul(step(0.8, plume.w))), 0.08, sleek));
  // feathers scatter more than they mirror; only the eye and the bill shine
  m.specularIntensityNode = varying(mix(mix(crow ? 0.12 : 0.18, crow ? 0.2 : 0.26, step(0.82, plume.w)), 1, sleek));
  return m;
}
