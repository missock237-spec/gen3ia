# SD-Turbo attribution and license notice

This compatibility pipeline uses `stabilityai/sd-turbo`, a third-party model developed by Stability AI. It is not a Gen3ia-owned foundation model.

## Commercial use

The SD-Turbo model card directs users to the Stability AI Community License for commercial use. Under the current license, commercial-purpose use of Stability AI Materials or derivative works requires registration with Stability AI. If the user or its affiliates generate more than USD 1,000,000 in annual revenue, the Community License terminates and an Enterprise License is required.

Official documents:
- Model card: https://huggingface.co/stabilityai/sd-turbo
- License: https://huggingface.co/stabilityai/sd-turbo/blob/main/LICENSE.md
- Registration: https://stability.ai/community-license
- Enterprise licensing: https://stability.ai/enterprise

## Distribution and attribution

When Stability AI Materials or a derivative work, or a product/service that uses any portion of them, is distributed or made available to a third party, the license requires:
1. providing a copy of the license agreement;
2. retaining the required attribution in a distributed `Notice` file:
   `This Stability AI Model is licensed under the Stability AI Community License, Copyright © Stability AI Ltd. All Rights Reserved`;
3. prominently displaying `Powered by Stability AI` on the related website, user interface, blog post, about page, or product documentation.

Confirm the current license before deployment or distribution because Stability AI may update its terms.

## Restriction on a separate Gen3ia foundation model

The license prohibits using Stability AI Materials, derivative works, or their outputs to create or improve a separate foundational generative AI model (with the license's stated exception for Stability AI Models and Derivative Works). Therefore:
- this pipeline may adapt the SD-Turbo model itself as a derivative LoRA;
- do not use SD-Turbo weights, derivatives, or generated outputs as training/teacher material for a new Gen3ia foundational model;
- the future Gen3ia foundation model requires an independent, rights-cleared corpus and independent training/teacher signals.

This notice is informational and is not legal advice. Obtain legal review for the actual Gen3ia commercial deployment and licensing position.
