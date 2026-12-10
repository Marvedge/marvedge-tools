\# T-00034 – Cross-Browser and Mobile QA Report



\## Overview



Performed manual cross-browser and responsive testing of the four integrated Marvedge tools following their integration into master.



\### Tools Tested



1\. T-00030 – Image Compressor

2\. T-00031 – Image Resizer and Cropper

3\. T-00032 – Image Format Converter

4\. T-00033 – PDF Merger and Splitter



\## Browser Compatibility



| Tool | Google Chrome | Microsoft Edge |

|---|---|---|

| Image Compressor | Passed | Passed |

| Image Resizer and Cropper | Passed | Passed |

| Image Format Converter | Passed | Passed |

| PDF Merger and Splitter | Passed | Passed |



\## Responsive Testing



Manually inspected the four tools in desktop and mobile-responsive views.



| Tool | Desktop | Mobile-responsive view |

|---|---|---|

| Image Compressor | Passed | Passed |

| Image Resizer and Cropper | Passed | Passed |

| Image Format Converter | Passed | Passed |

| PDF Merger and Splitter | Passed | Passed |



No reproducible layout problems, overlapping controls or horizontal overflow were observed during the testing performed.



\## Functional Verification



\- Image upload and processing workflows were checked.

\- Image resizing, cropping and aspect-ratio controls were checked.

\- Image format conversion and output downloads were checked.

\- PDF merging, page management and splitting workflows were checked.

\- Invalid-file handling was inspected.

\- Generated output files were checked.



\## Findings



The previously observed issues involving invalid image uploads and the Image Compressor output-format selector were rechecked. No remaining reproducible issues were observed during the final manual verification.



The Image Resizer and Cropper also received targeted improvements and regression tests under T-00031.



\## Final Result



All four tools passed the manual browser and responsive checks performed in Google Chrome and Microsoft Edge.



No reproducible cross-browser or mobile-layout issues remained in the final verification.
