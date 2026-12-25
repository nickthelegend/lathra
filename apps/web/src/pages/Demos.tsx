import { DEMOS, type Demo } from "../components/Minis";
import { Built } from "./Landing";

/** /demos: three apps, one engine. */
export function Demos() {
  return <main className="land demos5"><Built head="Three apps, one engine" apps={Object.keys(DEMOS) as Demo[]} /></main>;
}
