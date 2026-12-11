"use client";

import { motion, useReducedMotion } from "framer-motion";
import { BookOpen, FileText, GraduationCap, Sparkles } from "lucide-react";

export function EducationScene() {
  const reduceMotion = useReducedMotion();

  return (
    <div className="education-scene" aria-hidden="true">
      <div className="scene-orbit scene-orbit-one" />
      <div className="scene-orbit scene-orbit-two" />
      <motion.div
        className="scene-glow"
        animate={reduceMotion ? undefined : { scale: [1, 1.08, 1], opacity: [0.45, 0.65, 0.45] }}
        transition={{ duration: 5, repeat: Infinity, ease: "easeInOut" }}
      />
      <motion.div
        className="scene-card scene-card-back"
        animate={reduceMotion ? undefined : { y: [-5, 5, -5], rotateZ: [-8, -5, -8] }}
        transition={{ duration: 6, repeat: Infinity, ease: "easeInOut" }}
      >
        <FileText className="h-8 w-8 text-muted-foreground" />
        <span className="scene-line scene-line-wide" />
        <span className="scene-line" />
        <span className="scene-line scene-line-short" />
      </motion.div>
      <motion.div
        className="scene-book"
        animate={reduceMotion ? undefined : { y: [4, -5, 4], rotateY: [-8, 0, -8] }}
        transition={{ duration: 5, repeat: Infinity, ease: "easeInOut" }}
      >
        <div className="scene-book-cover">
          <BookOpen className="h-12 w-12 text-white/90" />
          <span>EXAMFORGE</span>
        </div>
        <div className="scene-book-pages" />
      </motion.div>
      <motion.div
        className="scene-cap"
        animate={reduceMotion ? undefined : { y: [-8, 4, -8], rotateZ: [6, -2, 6] }}
        transition={{ duration: 4.5, repeat: Infinity, ease: "easeInOut" }}
      >
        <GraduationCap className="h-16 w-16 text-background drop-shadow-lg" />
      </motion.div>
      <motion.div
        className="scene-note"
        animate={reduceMotion ? undefined : { y: [5, -5, 5], rotateZ: [7, 11, 7] }}
        transition={{ duration: 5.5, repeat: Infinity, ease: "easeInOut" }}
      >
        <Sparkles className="h-5 w-5 text-foreground" />
        <span>90</span>
        <small>marks</small>
      </motion.div>
      <div className="scene-base">
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}
