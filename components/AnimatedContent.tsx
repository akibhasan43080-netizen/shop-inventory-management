'use client';

import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { gsap } from 'gsap';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface AnimatedContentProps extends React.HTMLAttributes<HTMLDivElement> {
  children?: React.ReactNode;
  container?: string | HTMLElement | null;
  distance?: number;
  direction?: 'vertical' | 'horizontal';
  reverse?: boolean;
  duration?: number;
  ease?: string;
  initialOpacity?: number;
  animateOpacity?: boolean;
  scale?: number;
  blur?: number;
  rotate?: number;
  tilt?: number;
  wipe?: 'none' | 'up' | 'down' | 'left' | 'right' | 'center';
  threshold?: number;
  delay?: number;
  stagger?: number;
  staggerFrom?: 'start' | 'end' | 'center' | 'edges' | 'random';
  trigger?: 'scroll' | 'mount';
  once?: boolean;
  scrub?: boolean | number;
  disappearAfter?: number;
  disappearDuration?: number;
  disappearEase?: string;
  onStart?: () => void;
  onComplete?: () => void;
  onDisappearanceComplete?: () => void;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Lightweight, zero-latency entrance wrapper.
 * - Never hides content behind visibility:hidden or slow scroll-observers.
 * - Runs once per mount with a crisp micro-motion (<=160ms, <=6px) so re-renders never flash or "refresh" sections.
 */
const AnimatedContent: React.FC<AnimatedContentProps> = ({
  children,
  container: _container,
  distance = 6,
  direction = 'vertical',
  reverse = false,
  duration = 0.16,
  ease = 'power2.out',
  initialOpacity: _initialOpacity,
  animateOpacity = true,
  scale: _scale,
  blur: _blur,
  rotate: _rotate,
  tilt: _tilt,
  wipe: _wipe,
  threshold: _threshold,
  delay = 0,
  stagger = 0,
  staggerFrom = 'start',
  trigger: _trigger,
  once: _once,
  scrub: _scrub,
  disappearAfter: _disappearAfter,
  disappearDuration: _disappearDuration,
  disappearEase: _disappearEase,
  onStart,
  onComplete,
  onDisappearanceComplete: _onDisappearanceComplete,
  className = '',
  style,
  ...props
}) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const hasAnimatedRef = useRef(false);
  const callbacksRef = useRef({ onStart, onComplete });
  callbacksRef.current = { onStart, onComplete };

  useIsomorphicLayoutEffect(() => {
    const el = ref.current;
    if (!el || hasAnimatedRef.current) return undefined;
    hasAnimatedRef.current = true;

    const reduce =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);

    if (reduce) {
      callbacksRef.current.onComplete?.();
      return undefined;
    }

    const cappedDistance = Math.min(Math.abs(distance), 6) * (reverse ? -1 : 1);
    const cappedDuration = Math.min(Math.max(duration, 0.08), 0.16);
    const cappedDelay = Math.min(Math.max(delay, 0), 0.04);
    const axis = direction === 'horizontal' ? 'x' : 'y';

    const ctx = gsap.context(() => {
      const targets = stagger > 0 && el.children.length ? Array.from(el.children) : [el];
      const toVars: gsap.TweenVars = {
        [axis]: 0,
        opacity: 1,
        duration: cappedDuration,
        delay: cappedDelay,
        ease,
        clearProps: 'transform,opacity,willChange',
        onStart: () => callbacksRef.current.onStart?.(),
        onComplete: () => callbacksRef.current.onComplete?.(),
      };
      if (stagger > 0) {
        toVars.stagger = { each: Math.min(stagger, 0.02), from: staggerFrom as gsap.StaggerVars['from'] };
      }

      gsap.fromTo(
        targets,
        {
          [axis]: cappedDistance,
          opacity: animateOpacity ? 0.92 : 1,
        },
        toVars
      );
    }, el);

    return () => {
      ctx.revert();
    };
    // Run strictly once on initial mount so parent re-renders never blank or replay content
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div ref={ref} className={className} style={style} {...props}>
      {children}
    </div>
  );
};

export default AnimatedContent;
