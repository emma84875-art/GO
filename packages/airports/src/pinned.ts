// The source file the production import accepts by default. Its SHA-256 and size were measured from the file the owner
// supplied (OurAirports airports.csv, uploaded to the ChatGPT Library on 5 December 2026). The file carries no version or
// date of its own, so provenance is the checksum. A different file is refused unless the importer is told explicitly.
export const PINNED_SOURCE = {
  sha256: 'feee91e90bdaf42abd047b2b98f060ab39d647b822a3a0ac9d3af87856b6b5c1',
  bytes: 12774864,
  recordCount: 86476,
} as const;
