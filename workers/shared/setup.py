from setuptools import setup, find_packages

setup(
    name="rosario_contracts",
    version="1.0.0",
    packages=find_packages(),
    install_requires=[
        "pydantic>=2.0",
        "redis>=4.0",
    ],
)
