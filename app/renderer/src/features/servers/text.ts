// Whether there is anything to read in it. ssh is silent until it asks something
// or is in, but Windows' console sets the screen up before that.
export const showsText = (data: string): boolean =>
  /\S/.test(data.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[ -/]*[0-~]/g, "").replace(/[\x00-\x1f\x7f]/g, ""));
