import { APPS, type App } from "../components/Minis";
import { Built } from "./Landing";

/** /demos: four apps, one engine. */
export function Demos() {
  return <main className="land demos5"><Built head="Four apps, one engine" apps={Object.keys(APPS) as App[]} /></main>;
}
