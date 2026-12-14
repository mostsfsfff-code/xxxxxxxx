# Notice — src/data/arcommon.js

`src/data/arcommon.js` is an adaptation (a list of the most frequent word types, normalised) of the **CAMeL Arabic Frequency Lists** (DA, v1.0):

> Obeid, O., Zalmout, N., Khalifa, S., Taji, D., Oudah, M., Alhafni, B., Inoue, G., Eryani, F., Erdmann, A., Habash, N. (2020). *CAMeL Tools: An Open Source Python Toolkit for Arabic Natural Language Processing.* LREC. — Data: CAMeL Lab, New York University Abu Dhabi, https://github.com/CAMeL-Lab/Camel_Arabic_Frequency_Lists

It is distributed under the same licence as the source data, **Creative Commons Attribution-ShareAlike 4.0 International** (https://creativecommons.org/licenses/by-sa/4.0/).  Changes: types normalised (letters unified, diacritics removed) and kept if their DA count is ≥ 50 000.  Rebuild: `tools/build-arlex.py`.
The rest of the project is not part of this adaptation.  (This note is not legal advice: check the licence terms before redistributing the data inside a commercial product.)
