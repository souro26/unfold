"""
Unfold Multi-Grade RLHF / DPO Fine-Tuning Script (HuggingFace TRL + LoRA)

Trains an open-weights model (e.g., Qwen2.5, Llama-3.1, Nemotron) on
(prompt, chosen, rejected) preference pairs exported from Unfold across
all grade levels (Grades 3-5 through College), Socratic vs Direct modes,
and Blackboard visual lesson plans.

Install:
  pip install torch transformers datasets peft trl accelerate bitsandbytes

Run:
  python rlhf/train_dpo.py --model Qwen/Qwen2.5-7B-Instruct --dataset rlhf/out/train_dpo.jsonl --out rlhf/checkpoints/unfold-dpo
"""

import argparse
from datasets import load_dataset
from peft import LoraConfig
from transformers import AutoModelForCausalLM, AutoTokenizer
from trl import DPOConfig, DPOTrainer


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default="Qwen/Qwen2.5-7B-Instruct")
    parser.add_argument("--dataset", default="rlhf/out/train_dpo.jsonl")
    parser.add_argument("--out", default="rlhf/checkpoints/unfold-dpo")
    parser.add_argument("--epochs", type=int, default=2)
    parser.add_argument("--beta", type=float, default=0.1)
    args = parser.parse_args()

    ds = load_dataset("json", data_files=args.dataset, split="train")
    tokenizer = AutoTokenizer.from_pretrained(args.model)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    model = AutoModelForCausalLM.from_pretrained(args.model, device_map="auto")

    peft_config = LoraConfig(
        r=16,
        lora_alpha=32,
        lora_dropout=0.05,
        bias="none",
        task_type="CAUSAL_LM",
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj"],
    )

    training_args = DPOConfig(
        output_dir=args.out,
        num_train_epochs=args.epochs,
        per_device_train_batch_size=2,
        gradient_accumulation_steps=4,
        learning_rate=5e-6,
        beta=args.beta,
        logging_steps=10,
        save_strategy="epoch",
        bf16=True,
        remove_unused_columns=False,
    )

    trainer = DPOTrainer(
        model=model,
        args=training_args,
        train_dataset=ds,
        processing_class=tokenizer,
        peft_config=peft_config,
    )
    trainer.train()
    trainer.save_model(args.out)


if __name__ == "__main__":
    main()
