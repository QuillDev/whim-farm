import { cowBounce, tickBison, tickCow } from './cow-skins.mjs';

// Preview the actual rigs in the pasture without moving a live player.
export function createPortrait(scene, camera, makeCow, makeBison) {
  const cow = makeCow('');
  const bison = makeBison('');
  for (const animal of [cow, bison]) {
    animal.visible = false;
    animal.userData.sprite.visible = false;
    animal.traverse(o => { if (o.isMesh) o.userData.rank = -1; });
    scene.add(animal);
  }
  return (selection, t, reduced) => {
    const isBison = selection === 'bison';
    if (selection === 'cow' && !cow.visible && !reduced) cowBounce(cow);
    cow.visible = selection === 'cow';
    bison.visible = isBison;
    if (!selection) return null;
    const animal = isBison ? bison : cow;
    const narrow = innerWidth < 760;
    const distance = (isBison ? 5.4 : 4.45) * (narrow ? Math.max(1.42, 0.7 / camera.aspect) : Math.max(1, 1.38 / camera.aspect));
    const side = narrow ? 0 : Math.min(4, camera.aspect * distance * 0.33);
    const x = narrow ? -9.5 : -16;
    camera.position.set(x, 1.73, 0);
    camera.rotation.set(narrow ? -0.38 : 0.02, 0, 0);
    animal.position.set(x - side, 0, -distance);
    animal.rotation.y = Math.atan2(side, distance) + 0.38 + (reduced ? 0 : Math.sin(t * 0.68) * 0.12);
    if (isBison) tickBison(animal, 1.15, -0.23);
    else {
      cow.userData.tail.rotation.z = Math.sin(t * 2.1) * 0.35;
      tickCow(cow);
    }
    animal.updateMatrixWorld();
    return animal;
  };
}
