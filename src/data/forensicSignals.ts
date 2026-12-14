export interface ForensicSignalItem {
  id: string;
  title: string;
  detail: string;
}

export const DETECTION_SIGNALS: ForensicSignalItem[] = [
  {
    id: 'lighting',
    title: 'Lighting & Specular Reflection Consistency',
    detail:
      'Compare catchlights in the eyes and shadow falloff on the cheekbones against the surrounding room light source.',
  },
  {
    id: 'cadence',
    title: 'Micro-Expression & Blink Cadence',
    detail:
      'Synthetic face rigs often exhibit overly uniform blink intervals or static forehead muscles during emphatic speech.',
  },
  {
    id: 'acoustics',
    title: 'Acoustic Room-Tone Continuity',
    detail:
      'Synthesized studio TTS lacks natural ambient room reverberation from the depicted visual environment.',
  },
  {
    id: 'provenance',
    title: 'Provenance Watermarking & Disclosure',
    detail:
      'Responsible educational tools embed explicit visual disclosures and never obscure synthetic origin.',
  },
];
