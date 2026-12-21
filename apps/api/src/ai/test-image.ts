/** A 200x80 white image with the number 42 in black. Used by "Test connection" to prove a model can read images. */
export const TEST_IMAGE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAMgAAABQAQMAAABmo6jzAAAABlBMVEUPDw////+OvKqPAAAACXBIWXMAAAsTAAALEwEAmpwYAAAA2UlEQVRIie3SwQnDMAwF0J+qkEshCxS8SCGLFeLRPIpH8NEHYxUl0LixNEBodLMfGEtfYKtwCZ9kBpGY/aRJIK4YDMmAJp44AbMiII6mBMD1UkVumHTxLihSROY49pJFlqTJnRhLViQ9iMGaRFueJG8qEl4i2g/8Jko//i0SFYEtRST0E63DKr5PoWyi5FNIpGLpJI8iRdmDtEpWdidNIol6iU5kD44PsofNXwmQvfHOEsyGlL0d/pXcLia3kgZLIlkS9na4ebgQe4BOJofC8eKSptAefup/5AOsSiD35fQTCgAAAABJRU5ErkJggg==',
  'base64',
);

/** True when the model's answer to "what number is in the picture?" contains 42. */
export const readsTestImage = (answer: string): boolean => /\b42\b/.test(answer);
