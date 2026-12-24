import { Transition } from 'framer-motion';

export const pressTransition: Transition = {
  duration: 0.12,
  ease: [0.22, 1, 0.36, 1],
};

export const contentTransition: Transition = {
  duration: 0.18,
  ease: [0.22, 1, 0.36, 1],
};

export const sheetTransition: Transition = {
  duration: 0.26,
  ease: [0.22, 1, 0.36, 1],
};

export const springSoft: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 34,
};

export const springSnappy: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 34,
};

// Compatibilita: nessun effetto aura, solo transizione accento breve.
export const auraTransition: Transition = contentTransition;
