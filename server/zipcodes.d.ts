declare module 'zipcodes' {
  export function lookup(zip: string): { zip: string; latitude: number; longitude: number; city: string; state: string } | undefined;
  export function radius(zip: string, miles: number): string[];
  export function distance(a: string, b: string): number | null;
}
