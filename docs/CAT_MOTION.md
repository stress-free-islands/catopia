# Catopia — Cat Model and Motion

How the cats are built and animated, every pose, action and interaction they can show, and how each was checked against what real cats do. It reflects the repository as of 8 December 2026. Source pointers are given so each claim can be checked; the images were rendered from the game itself in headless Chrome.

## 1. Principles

- **The mesh is the fur envelope, not a skeleton.** A real cat's outline is mostly fur, and fur compresses: when a cat sits or lies down its legs fold into the body and the belly flattens on the ground. The resting poses therefore tuck limbs deep into the torso and let the body sink a little into the ground rather than hold parts apart to avoid overlap. Hard interpenetration that reads as one solid passing through another (a paw through the head) is still avoided and measured ([§5](#5-how-the-poses-were-verified)).
- **Anatomy first.** Joint positions follow a cat's skeleton: a shoulder joint at the front of the chest, an elbow set back under the chest, a hock behind the hip, a neck that bends along its length ([§2](#2-the-rig)).
- **Behaviour from observation.** Poses and sequences were taken from how cats actually carry themselves, with the cat in Gints Zilbalodis's film *Flow* as the reference for how much posture, ears, tail and eyes can say without a word (its animators worked from libraries of cat footage and from their own pets, aiming at "naturalism rather than realism" [[1]](#references), [[2]](#references)). Written sources on sitting and sleeping postures are cited where used.
- **No overhead.** Everything is procedural: a target pose per animation id plus small cyclic motions, eased each frame ([src/render/catAnim.ts](../src/render/catAnim.ts)). Adding the neck joint and the new poses changed the triangle count by nothing and the per-frame work per cat by a few quaternion products.

## 2. The rig

Twenty-six bones ([catModel.ts:14](../src/render/catModel.ts#L14)): root, hips, spine, neck, head, two ears, two eyes, two front legs of upper arm, forearm and paw, two hind legs of thigh, shin, foot and toes, and a three-segment tail. Measurements below are model units; the standing cat's back is 0.275 above the ground and its shoulder joint 0.19 (drawn 1.7× life size, [types.ts:20](../src/sim/types.ts#L20)).

| Joint | Model | Real cat | Note |
| --- | --- | --- | --- |
| Shoulder joint | 0.19 up, front of the chest | about 0.65–0.7 of the height at the withers | the scapula above it is skinned to the spine, so it stays with the body while the leg swings |
| Elbow | 0.12 up, 0.036 behind the shoulder ([`ELBOW_Y`, `ELBOW_BACK`](../src/render/catModel.ts#L27)) | sits against the chest, just below the body line [[3]](#references) | the humerus slopes down and back; the point of the elbow shows at the back of the leg |
| Forearm and wrist | from the elbow down and 17° forward to a paw under the shoulder | near vertical | slimmer than the upper arm; a narrow wrist, then a small paw. The paw flexes at the wrist (`FLP`, `FRP`): it is kept level by the front-leg IK and laid flat in the sphinx sleep, where the forearms lie along the ground; before, it was rigid with the forearm and stood on end, pads to the front, whenever the forearm lay flat |
| Hip, knee, hock | hip 0.19 up at the back of the pelvis, 0.035 ahead of the tail root and 0.3 behind the shoulder ([`HIP_Z`](../src/render/catModel.ts#L38)); knee 0.135 up and 0.055 forward; hock 0.077 up and 0.01 behind the hip ([`KNEE_Y` …](../src/render/catModel.ts#L36)) | the hip joint sits just below and ahead of the tail root; thigh : shin : foot about 0.078 : 0.087 : 0.078, near a cat's femur : tibia : metatarsus with toes | a zigzag, as a cat's: the thigh grows out of the hip at the back of the rump and slopes forward to a knee that shows just below the belly, the shin back to the hock, the foot down to a paw under the hip, so the back of the thigh is the back of the cat. The knee folds forward, the hock backward. Seen from behind the leg also comes inward below the hip: the knee sits 0.009 inboard of the hip joint and the hock and foot 0.0135, so the hind paws stand 0.073 apart, a little wider than the front paws (0.064) and well inside the 0.1 of the hips themselves ([`HXK`, `HXL`](../src/render/catModel.ts#L317)). The toes flex at the ball of the foot so the paw stays flat on the ground whether the cat stands on its toes or sits with the foot laid down |
| Neck base | 0.245 up, 0.13 forward of the hips | | carries 45 % of every head turn ([catAnim.ts `NECK_SHARE`](../src/render/catAnim.ts)) |
| Head | 0.275 up, 0.19 forward | | the atlas joint; carries the remaining 55 % |

Before this work the front leg had a single middle joint at 0.1 that folded like a wrist, so the leg stood as a straight, evenly thick column with no elbow and widened toward an oversized paw. Now the upper arm slopes back to a visible elbow, the forearm is slim and the paw small, and the leg bends at the elbow when it swings:

| Before | After |
| --- | --- |
| ![Cat old rig standing, side view](img/cats/before_idle_side.jpg) | ![Cat standing, side view](img/cats/idle_side.jpg) |

The hind leg had one middle joint at the hock and a knee drawn only in the mesh, so it stood as a nearly upright column and, sitting, could only slant forward as a stick with the foot laid ahead of it. It now has a knee joint: standing, the thigh slopes forward to a knee just under the belly and the shin back to a hock well behind, as a cat's does; sitting, the thigh points forward and up to a knee at the front of the haunch, the shin folds back down to a hock on the ground, and the foot lies flat ahead of it. The hip joint itself was first set at the middle of the rump, so the thigh hung from the belly with a long haunch behind it; it now sits at the back of the pelvis, just ahead of the tail root, where a cat's is. The hind legs also used to drop straight down from the hips' full width, so from behind the cat stood with its feet splayed at the edges of its rump; the shin and foot now come inward so the paws stand under the hips.

| Before | After |
| --- | --- |
| ![Cat old rig sitting, side view](img/cats/before_sit_side.jpg) | ![Cat sitting, side view](img/cats/sit_side.jpg) |

Legs are placed by IK from a paw target ([`ik`, `ikHind`](../src/render/catAnim.ts)); gaits and the standing poses give the paw's position on the ground and the body's pitch, and the joint angles follow. For a hind leg the foot's angle is prescribed (a cat stands on its toes, the foot leaning back as the leg reaches forward and forward as it pushes off), the hock follows from the paw, and thigh and shin meet it with the knee forward. Resting poses give the three hind segments' angles directly. The shoulder's and hip's positions after the body is posed are computed in closed form ([`shoulderAt`, `hipAt`](../src/render/catAnim.ts)) so that a sitting or crouching cat's paws land on the ground whatever the pelvis and spine are doing.

Tail joints are driven in world terms: each segment's pitch is measured from the level ground and its turn about the upright axis, whatever the pelvis does ([catAnim.ts, tail block in `poseCat`](../src/render/catAnim.ts)). A tail laid along the ground and curled round therefore stays on the ground; a raised tail keeps its curve as the hips rock.

## 3. Poses and actions

Animation ids are in [types.ts:11](../src/sim/types.ts#L11); the pose for each is in [`target`](../src/render/catAnim.ts). "Trigger" is where the simulation chooses it ([src/sim/behavior.ts](../src/sim/behavior.ts)).

### Standing and moving

| | |
| --- | --- |
| ![Cat standing, side view](img/cats/idle_side.jpg) | **Idle** — standing, looking about, tail swaying. Trigger: a cat with nothing to do, or just arrived somewhere. A standing cat sits down after 2–5 s ([behavior.ts `choose`](../src/sim/behavior.ts#L400)); real cats rarely stand still for long. |
| ![Cat walking, side view](img/cats/walk_side.jpg) | **Walk** — a four-beat lateral-sequence walk (left hind, left fore, right hind, right fore), planted paws, a glance to the side now and then. Tail carriage varies by temperament, from low to high. |
| ![Cat running, side view](img/cats/run_side.jpg) | **Run** — a rotary gallop, ears pinned back. Trigger: running for shelter, chasing in play. |
| ![Cat stalking, side view](img/cats/stalk_side.jpg) | **Stalk** — a low creep, head below the shoulders, ears pricked forward, tail tip twitching. Trigger: hunting in the grass. |
| ![Cat pouncing, side view](img/cats/pounce_side.jpg) | **Pounce** — a crouch with a hind-end wiggle, then the leap and landing back into the crouch. The leap carries the cat forward about a body and a half along its heading; the simulation keeps a pouncing cat at one spot, so the renderer takes it out, turns it about through the next crouch, and leaps it back, every leap starting from wherever the cat is. When the pounce ends with the cat out, it absorbs the offset over its next run, or walks back if left standing, always facing the way it actually travels ([Cats.tsx `hopH`](../src/render/Cats.tsx#L163)). Trigger: the catch, play. |

### Sitting

| | |
| --- | --- |
| ![Cat sitting, side view](img/cats/sit_side.jpg) | **Sit** — pelvis on the ground, back rising at about 40°, chest lifted as high as the straight forelegs allow, head level, forelegs straight down from the shoulder and close together. The hind legs fold as a sitting cat's do: with the hip joint now low by the ground, the thigh points forward and up to the knee, which shows as the rounded front of the haunch about a third of the way up the body; the shin runs from the knee back down to the hock on the ground beneath the hip; the foot lies flat on the ground pointing forward and a little outward, so each hind foot is just outside and behind the front paws [[4]](#references). The tail lies on the ground and curls round the haunch. While sitting the cat breathes, blinks slowly every ten seconds or so, turns one ear at a time to sounds and stirs the tip of its tail. |
| ![Cat sitting, front view](img/cats/sit_front.jpg) | The same from the front: the hind toes show outside the forelegs, as in photographs of sitting cats. |
| ![Cat watching, three-quarter view](img/cats/watch_q.jpg) | **Watch** — the sit, with the head scanning slowly. Trigger: a vista at golden hour, or a quiet spell. |
| ![Cat fishing, side view](img/cats/fish_side.jpg) | **Fish** — the sit at the water's edge, leaning forward, one forepaw flashing out every few seconds. |

### Lying

Cats sleep in a few characteristic ways; three are modelled and assigned per cat so that a group asleep looks varied. In none of them is the head held up: it rests on the paws or on the ground [[5]](#references).

| | |
| --- | --- |
| ![Cat sleeping on its side, side view](img/cats/sleep_side.jpg) | **Sleep, side sleeper** — flat on one flank, legs stretched out, cheek on the ground. The body is rolled 72° about its own axis; the lower pair of legs is lifted level and the upper pair rests on it. |
| ![Cat sleeping curled, three-quarter view](img/cats/sleepC_q.jpg) | **Sleep, crescent** — on one side, the spine flexed so the back bows round, legs drawn up, chin tucked toward the paws, tail round toward the nose: the heat-conserving curl. |
| ![Cat sleeping sphinx-fashion, three-quarter view](img/cats/sleepS_q.jpg) | **Sleep, sphinx** — chest resting on the elbows, forearms lying level on the ground side by side, the neck dipped (a neck bend of its own, not the head's) so the chin and muzzle rest on the forearms just behind the wrists, the head rolled a little to one side. |
| ![Cat loafing, side view](img/cats/loaf_side.jpg) | **Loaf** — forelegs folded under the chest and hind legs under the haunches, hidden in the fur; head up, dozing; slow blinks. Trigger: resting, nursing, nesting, waiting out rain. |
| ![Cat old rig sleeping, side view](img/cats/before_sleep_side.jpg) | For comparison, the previous sleep: a plank-like body with the head raised. |

### Grooming, eating, drinking

| | |
| --- | --- |
| ![Cat grooming a paw, side view](img/cats/groom_side.jpg) | **Groom** — a 15 s round: lick a forepaw held up under the mouth (elbow bent, head dipping to it), wipe it over the cheek and ear with that ear folded flat, lower the paw, then twist round and wash a flank. Trigger: after meals and naps, and when comfort is low. |
| ![Cat washing a flank, three-quarter view](img/cats/groom3_q.jpg) | The flank wash: the forequarters curl round to the left and the head turns right back over the shoulder, muzzle down in the fur of the upper flank, nodding as it licks; the neck joint lets it reach that far without kinking at the skull. The head used to turn only a quarter round and hang in the air in front of the shoulder, a good hand's width from the fur. The head's pitch is applied about the body's side axis after its turn, so with the head facing backward a nod toward the flank is a negative pitch ([catAnim.ts:320](../src/render/catAnim.ts#L320)). |
| ![Cat eating, side view](img/cats/eat_side.jpg) | **Eat** — head down to the catch, forelegs planted slightly forward, hindquarters a little raised. **Drink** is the same with a faster lap. |

### New with this work

| | |
| --- | --- |
| ![Cat stretching, bowed, side view](img/cats/stretch_side.jpg) | **Stretch (1)** — waking up: the long bow, forelegs reaching out along the ground, chest down, rump high, eyes narrowed. Trigger: every waking, for 6 s, before washing or sitting ([behavior.ts `finish`](../src/sim/behavior.ts#L338)). |
| ![Cat stretching, arched, side view](img/cats/stretch2_side.jpg) | **Stretch (2)** — up, with the back arched. |
| ![Cat stretching a hind leg, three-quarter view](img/cats/stretch3_q.jpg) | **Stretch (3)** — one hind leg stretched out behind, toes pointed, then shaken back under. |
| ![Cat shaking off, side view](img/cats/shake_side.jpg) | **Shake** — a fast twist that starts at the head and runs down the body to the tail, ears flat, eyes shut. Trigger: arriving at shelter wet, for 1.7 s, then sit or loaf ([behavior.ts `arrive`](../src/sim/behavior.ts#L130)). |

**Ears.** Ear carriage is set per pose ([`ears`](../src/render/catAnim.ts)): pinned back at a run, while shaking and while rubbing a friend; pricked forward when stalking, pouncing and fishing; laid out sideways in sleep; swivelling one at a time while sitting. Occasional ear flicks and blinks keep every still cat alive.

## 4. Interactions

| Interaction | What is shown | Where |
| --- | --- | --- |
| **Nuzzling** | Two friends step into place head beside head, facing opposite ways, each on the other's left, and rub cheeks with a nodding motion, eyes half closed, ears laid back. Spacing is shared between the simulation and the renderer so the cheeks touch without the heads sinking into each other. | [behavior.ts `nuzzleTick`](../src/sim/behavior.ts#L231), [catAnim.ts `nuzzle`](../src/render/catAnim.ts) |
| **Play** | A chase: one cat runs to a spot near its partner and drops into the pounce crouch; the partner answers. Solo play pounces on leaves and butterflies. | [behavior.ts `play`](../src/sim/behavior.ts#L300) |
| **Keeping company** | A cat that arrives to find its friend busy sits down beside them for a few minutes instead; cats watching a vista within a few metres of each other grow fonder of each other. | [behavior.ts `engage`](../src/sim/behavior.ts#L184), [`finish` watch](../src/sim/behavior.ts#L371) |
| **Mother and kittens** | Newborns sleep by the nest and nurse when the mother is beside them (she loafs, they loaf against her); kittens follow their mother when left behind. Kittens are drawn smaller with proportionally larger heads. | [behavior.ts `choose`](../src/sim/behavior.ts#L423), [Cats.tsx:166](../src/render/Cats.tsx#L166) |
| **Sharing shelter and rest** | Cats bump into one another and settle beside whoever is already in the spot they were heading for; bodies never overlap. | [world.ts `separate`](../src/sim/world.ts#L496), [behavior.ts:112](../src/sim/behavior.ts#L112) |

## 5. How the poses were verified

Every pose was checked in three ways, all against the running game rather than on paper.

1. **Joint measurement.** A browser probe reads the posed skeleton's joint positions in the cat's own frame ([.verify/video/s_bones.js](../.verify/video/s_bones.js), gitignored tooling). The numbers below are from the final poses (model units; the ground is 0).

   | Pose | Measurement | Result |
   | --- | --- | --- |
   | Sit | hind feet relative to the front paws | ball of the foot 0.027 outside and 0.18 behind the front paw's centre, paw flat on the ground (+0.014) and reaching forward |
   | Sit | hip, knee, hock, shoulder, rump | hip joint +0.030 (the pose is solved for 0.029, [`SIT_HIP_H`](../src/render/catAnim.ts)), knee +0.074 and 0.064 ahead of the hip, hock +0.016 on the ground beneath the hip, shoulder +0.187 (the forelegs reach 0.204 at full stretch), rump +0.004 (from the pelvis angle, and seen touching in the side view) |
   | Sit | tail tip | +0.016, on the ground, curled round the haunch |
   | Sleep, sphinx | chin on the forearms | lowest point of the head 0.001 above the forearms' top, 0.004 behind the wrists; forearms touching |
   | Sleep, side | cheek, nose, four paws | cheek +0.006, nose +0.043, paws +0.006 to +0.053 |
   | Sleep, crescent | cheek, nose, paws, tail tip | lower cheek −0.002, nose +0.060, paws +0.002 to +0.077 (upper pair resting on the lower), tail tip +0.008 |
   | Loaf | forepaws, tail tip | paws hidden −0.015 under the chest line, tail tip +0.008 |
   | Stand | elbow and paw | elbow 0.12 up and 0.036 back, paw under the shoulder |
   | Stand | hip, knee, hock, paw | hip 0.165 behind the body's centre (the rump ends at 0.218, the tail root is at 0.2), knee 0.135 up and 0.055 ahead of the hip, hock 0.077 up and 0.01 behind, paw under the hip with the foot meeting its rear half |

2. **Pose carry-over by forward kinematics.** The grooming and fishing poses had been solved on the old rig so that the paw meets the mouth without passing through the head. When the front leg's middle joint moved from a wrist to an elbow, the new joint angles were solved numerically so that the paw lands within 0.002 of where it did (a 640 × 640 grid search over both joints, matching paw position and direction), and the sitting, eating and crouching poses were re-derived from paw-on-ground targets through the IK instead of hand angles.

3. **Pose sheets and clips.** Every animation was rendered from the side, front and three-quarter view before and after each change (the images in this report are from those sheets), and a clip was recorded for each pose, action and interaction with a slow orbit, including the wake-up sequence (sleep → stretch → groom), the hunt (stalk → pounce → eat), rain (run → shake → sit), play, nuzzling, a kitten beside its mother and the Cat-eye view while walking.

4. **Interpenetration counts** (from the previous round, re-checked visually here): paw vertices inside the head mesh through the grooming round (only the paw tip touching the mouth remains) and head-vertex overlap for nuzzling pairs (at most about 5 %).

5. **Gait.** A planted paw slips at 9 % of body speed in the walk (measured in the browser earlier); the walk is the lateral sequence and the run the rotary gallop that cats use.

6. **Automated tests and types.** `npm test` passes (12 tests, including the nuzzling distance check at [tests/sim.test.ts:145](../tests/sim.test.ts#L145)) and the strict type check passes.

7. **Cost.** Five bones more (19 → 24: neck, two knees, two sets of toes), the same triangle counts (about 725 coarse, 2,370 fine), and a few extra quaternion products per cat per frame for the neck split and the tail.

## 6. Known limits

- The rig has one spine joint and one neck joint, so the sitting back is straighter than a real cat's S-curve, and the crescent is a wide curl rather than a tight ball.
- The trunk is long and deep relative to the forelegs (shoulder to hip 0.3 against a foreleg of 0.2; a cat's is nearer 1.4 : 1), so the sitting cat cannot be as upright as a real one: its pelvis tilts to about 40° and its hind feet sit about 0.18 behind the front paws, further than in the most upright sits. Setting the hip joint at the back of the pelvis, where it belongs, lengthened the trunk the sit has to fold and cost a little uprightness; a more upright sit would need a shorter or shallower body.
- There is no jaw, so the stretch has no yawn, and no pupil bone, so pupils do not dilate.
- The tail is about three-quarters of the body length, shorter than many cats', so a wrapped tail ends by the haunch rather than over the forepaws.
- Which sleeping posture a cat uses is fixed per cat (by its id), not chosen by temperature or mood.

## References

1. Zilbalodis, G., interview, Moving Image / Sloan (December 2024): grew up with cats and dogs; the animals' behaviour had to be right because viewers know it. <https://sloanwp.movingimage.org/2024/12/03/director-interview-gints-zilbalodis-on-flow/>
2. "Flow director Gints Zilbalodis on 'naturalism rather than realism'", Deadline via Yahoo, and The Film Stage interview: the animators worked from libraries of cat and dog video and their own pets, interpreting rather than copying. <https://thefilmstage.com/flow-director-gints-zilbalodis-on-animating-animals-allegories-and-cinema-vs-videogames>
3. Hepper, "Do cats have knees and elbows?": the elbow sits on the part of the leg just below the body. <https://articles.hepper.com/do-cats-have-knees-elbows/>; cat forelimb skeleton: <https://med.libretexts.org/Bookshelves/Anatomy_and_Physiology/Animal_Anatomy/Atlas_of_Comparative_Vertebrate_Anatomy/02%3A_Skeletal_systems/2.12%3A_Cat_limbs>
4. Kenyon College cat anatomy tutorial, hip adduction and abduction: when a cat sits the hind limb is abducted, the leg extending out to the side. <https://biology.kenyon.edu/heithausp/cat-tutorial/function/hipadd-ab.htm>; Hepper, "7 cat sitting positions": front legs under the body, back legs out. <https://www.hepper.com/cat-sitting-positions/>
5. Rover, "Cat sleeping positions" and Purina, "Cat sleeping positions": the crescent (curled nose to tail, head tucked), the loaf, the side sleeper with limbs stretched out. <https://www.rover.com/blog/cat-sleeping-positions>, <https://www.purina.com/articles/cat/behavior/understanding-cats/cat-sleeping-positions>
