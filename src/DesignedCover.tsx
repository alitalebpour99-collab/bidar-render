import React from "react";
import { AbsoluteFill } from "remotion";
import { VAZIR } from "./kit";

/**
 * The site's designed cover (bidar lib/social/cover.ts): its SVG of 1080 by
 * 1920 drawn as it comes, in the page so that it takes the Reel's own
 * Vazirmatn (the SVG names the font, it does not embed it). The worker draws
 * it as one still and lays it over the first frames of the Reel (burn.mjs);
 * the worker has already refused an SVG with anything that runs or loads.
 */
export type DesignedCoverProps = { svg: string };

export const DesignedCover: React.FC<DesignedCoverProps> = ({ svg }) => (
  <AbsoluteFill style={{ fontFamily: VAZIR, backgroundColor: "#0b1a2e" }}>
    <div style={{ width: 1080, height: 1920 }} dangerouslySetInnerHTML={{ __html: svg }} />
  </AbsoluteFill>
);
