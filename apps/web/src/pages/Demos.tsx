import { APPS, type App } from "../components/Minis";
import { Built } from "./Landing";

/** /demos: five apps, one engine. */
export function Demos() {
  return <main className="land demos5"><Built head="Five apps, one engine" apps={Object.keys(APPS) as App[]} /></main>;
}
