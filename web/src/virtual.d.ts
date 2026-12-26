declare module "virtual:project-report" {
  const text: string;
  export default text;
}
declare module "virtual:all-answers" {
  const answers: { recorded: string; predicted: string; chance: number }[];
  export default answers;
}
